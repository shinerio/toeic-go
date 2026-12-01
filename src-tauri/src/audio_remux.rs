//! Pure-Rust lossless remuxer from Ogg Opus (`.ogg`/`.opus`) to Apple Core Audio Format (`.caf`).
//!
//! Why: macOS WKWebView / AVFoundation does not natively play Ogg-encapsulated Opus,
//! while it natively decodes raw Opus packets inside a `.caf` container (`audio/x-caf`).
//! Repackaging strips Ogg page framing and writes CAF `desc` / `chan` / `pakt` / `data`
//! chunks with zero re-encoding so Windows and macOS can share the exact same `resources-full.zip`.

/// Compute decoded sample count (at 48 kHz) for a single raw Opus packet (RFC 6716 §3.1-3.2).
fn opus_packet_frames_48k(pkt: &[u8]) -> Result<u32, String> {
    if pkt.is_empty() {
        return Err("空的 Opus 数据包".to_string());
    }
    let toc = pkt[0];
    let config = toc >> 3;
    let frame_size_48k: u32 = match config {
        // SILK-only NB (0..=3), MB (4..=7), WB (8..=11): 10, 20, 40, 60 ms
        0 | 4 | 8 => 480,
        1 | 5 | 9 => 960,
        2 | 6 | 10 => 1920,
        3 | 7 | 11 => 2880,
        // Hybrid SWB (12..=13), FB (14..=15): 10, 20 ms
        12 | 14 => 480,
        13 | 15 => 960,
        // CELT-only NB (16..=19), WB (20..=23), SWB (24..=27), FB (28..=31): 2.5, 5, 10, 20 ms
        16 | 20 | 24 | 28 => 120,
        17 | 21 | 25 | 29 => 240,
        18 | 22 | 26 | 30 => 480,
        19 | 23 | 27 | 31 => 960,
        _ => 960,
    };

    let code = toc & 0x03;
    let frame_count: u32 = match code {
        0 => 1,
        1 | 2 => 2,
        3 => {
            if pkt.len() < 2 {
                return Err("无效的 Opus Code-3 数据包（缺少帧数头）".to_string());
            }
            let c = (pkt[1] & 0x3F) as u32;
            if c == 0 {
                return Err("无效的 Opus Code-3 数据包（帧数为 0）".to_string());
            }
            c
        }
        _ => 1,
    };

    Ok(frame_size_48k * frame_count)
}

/// Encode an unsigned integer as a CAF variable-length integer (big-endian 7-bit continuation).
fn write_caf_varint(out: &mut Vec<u8>, mut value: u64) {
    let mut tmp = [0u8; 10];
    let mut len = 0usize;
    tmp[len] = (value & 0x7F) as u8;
    len += 1;
    value >>= 7;
    while value > 0 {
        tmp[len] = ((value & 0x7F) as u8) | 0x80;
        len += 1;
        value >>= 7;
    }
    for i in (0..len).rev() {
        out.push(tmp[i]);
    }
}

fn write_chunk(out: &mut Vec<u8>, tag: &[u8; 4], payload: &[u8]) {
    out.extend_from_slice(tag);
    out.extend_from_slice(&(payload.len() as i64).to_be_bytes());
    out.extend_from_slice(payload);
}

/// Losslessly remux an Ogg Opus byte stream into an Apple Core Audio Format (`.caf`) byte buffer.
pub fn ogg_opus_to_caf(input: &[u8]) -> Result<Vec<u8>, String> {
    let mut pos = 0usize;
    let mut target_serial: Option<u32> = None;
    let mut current_pkt: Vec<u8> = Vec::new();
    let mut packets: Vec<Vec<u8>> = Vec::new();
    let mut last_valid_granule: i64 = -1;

    // 1. Parse Ogg pages (RFC 3533) and reassemble logical Opus packets
    while pos + 27 <= input.len() {
        if &input[pos..pos + 4] != b"OggS" {
            // Resync if trailing/leading junk bytes exist
            match input[pos + 1..].windows(4).position(|w| w == b"OggS") {
                Some(delta) => {
                    pos += 1 + delta;
                    continue;
                }
                None => break,
            }
        }

        let header_type = input[pos + 5];
        let granule_pos = i64::from_le_bytes(input[pos + 6..pos + 14].try_into().unwrap());
        let serial = u32::from_le_bytes(input[pos + 14..pos + 18].try_into().unwrap());
        let num_segments = input[pos + 26] as usize;

        let seg_table_start = pos + 27;
        let seg_table_end = seg_table_start + num_segments;
        if seg_table_end > input.len() {
            return Err("Ogg 分段表被截断".to_string());
        }

        let seg_table = &input[seg_table_start..seg_table_end];
        let body_len: usize = seg_table.iter().map(|&b| b as usize).sum();
        let body_start = seg_table_end;
        let body_end = body_start + body_len;
        if body_end > input.len() {
            return Err("Ogg 页面数据被截断".to_string());
        }

        // Lock onto the first Opus logical bitstream
        let is_bos = (header_type & 0x02) != 0;
        if target_serial.is_none() {
            if is_bos && body_len >= 8 && &input[body_start..body_start + 8] == b"OpusHead" {
                target_serial = Some(serial);
            } else {
                pos = body_end;
                continue;
            }
        } else if target_serial != Some(serial) {
            pos = body_end;
            continue;
        }

        // Track granule position for audio pages (packets 0 & 1 are OpusHead / OpusTags)
        if granule_pos >= 0 && packets.len() >= 2 {
            last_valid_granule = granule_pos;
        }

        let mut cursor = body_start;
        for &seg_len_u8 in seg_table {
            let seg_len = seg_len_u8 as usize;
            current_pkt.extend_from_slice(&input[cursor..cursor + seg_len]);
            cursor += seg_len;
            if seg_len < 255 {
                packets.push(std::mem::take(&mut current_pkt));
            }
        }

        pos = body_end;

        // Stop at EOS for the target logical stream
        if (header_type & 0x04) != 0 {
            break;
        }
    }

    if !current_pkt.is_empty() {
        packets.push(current_pkt);
    }

    if packets.len() < 3 {
        return Err("Ogg 文件不包含有效的 Opus 音频帧".to_string());
    }

    // 2. Parse OpusHead (RFC 7845 §5.1)
    let head = &packets[0];
    if head.len() < 19 || &head[0..8] != b"OpusHead" {
        return Err("缺少有效的 OpusHead 头部".to_string());
    }
    let channels = head[9] as u32;
    if channels == 0 || channels > 8 {
        return Err(format!("不支持的 Opus 声道数: {}", channels));
    }
    let pre_skip = u16::from_le_bytes([head[10], head[11]]) as i64;

    // Packet 1 is OpusTags; packets 2.. are raw Opus audio frames
    let audio_start = if packets[1].len() >= 8 && &packets[1][0..8] == b"OpusTags" {
        2
    } else {
        1
    };
    let audio_packets = &packets[audio_start..];
    if audio_packets.is_empty() {
        return Err("Opus 流中没有音频数据帧".to_string());
    }

    // 3. Measure frame counts per packet at 48 kHz
    let mut pkt_frames: Vec<u32> = Vec::with_capacity(audio_packets.len());
    let mut total_coded_frames: i64 = 0;
    let mut total_audio_bytes: usize = 0;
    for pkt in audio_packets {
        let f = opus_packet_frames_48k(pkt)?;
        pkt_frames.push(f);
        total_coded_frames += f as i64;
        total_audio_bytes += pkt.len();
    }

    let first_fpp = pkt_frames[0];
    let constant_fpp = if pkt_frames.iter().all(|&f| f == first_fpp) {
        first_fpp
    } else {
        0
    };

    // 4. Compute CAF priming / valid / remainder frames
    let priming_frames: i32 = pre_skip.min(total_coded_frames) as i32;
    let (valid_frames, remainder_frames): (i64, i32) =
        if last_valid_granule > pre_skip && last_valid_granule <= total_coded_frames {
            (
                last_valid_granule - pre_skip,
                (total_coded_frames - last_valid_granule) as i32,
            )
        } else {
            ((total_coded_frames - pre_skip).max(0), 0)
        };

    // 5. Assemble CAF binary buffer
    let estimated_size = 256 + audio_packets.len() * 4 + total_audio_bytes;
    let mut out = Vec::with_capacity(estimated_size);

    // CAF file header: 'caff', version=1, flags=0
    out.extend_from_slice(b"caff");
    out.extend_from_slice(&1u16.to_be_bytes());
    out.extend_from_slice(&0u16.to_be_bytes());

    // `desc` chunk (32 bytes)
    let mut desc = Vec::with_capacity(32);
    desc.extend_from_slice(&48000.0_f64.to_be_bytes()); // mSampleRate
    desc.extend_from_slice(b"opus"); // mFormatID ('opus')
    desc.extend_from_slice(&0u32.to_be_bytes()); // mFormatFlags
    desc.extend_from_slice(&0u32.to_be_bytes()); // mBytesPerPacket (variable)
    desc.extend_from_slice(&constant_fpp.to_be_bytes()); // mFramesPerPacket
    desc.extend_from_slice(&channels.to_be_bytes()); // mChannelsPerFrame
    desc.extend_from_slice(&0u32.to_be_bytes()); // mBitsPerChannel
    write_chunk(&mut out, b"desc", &desc);

    // `chan` chunk (12 bytes): Mono / Stereo / DiscreteInOrder
    let channel_layout_tag: u32 = match channels {
        1 => (100u32 << 16) | 1, // kAudioChannelLayoutTag_Mono
        2 => (101u32 << 16) | 2, // kAudioChannelLayoutTag_Stereo
        n => (147u32 << 16) | n, // kAudioChannelLayoutTag_DiscreteInOrder | n
    };
    let mut chan = Vec::with_capacity(12);
    chan.extend_from_slice(&channel_layout_tag.to_be_bytes());
    chan.extend_from_slice(&0u32.to_be_bytes()); // mChannelBitmap
    chan.extend_from_slice(&0u32.to_be_bytes()); // mNumberChannelDescriptions
    write_chunk(&mut out, b"chan", &chan);

    // `pakt` chunk (Packet Table)
    let mut pakt = Vec::with_capacity(24 + audio_packets.len() * 3);
    pakt.extend_from_slice(&(audio_packets.len() as i64).to_be_bytes());
    pakt.extend_from_slice(&valid_frames.to_be_bytes());
    pakt.extend_from_slice(&priming_frames.to_be_bytes());
    pakt.extend_from_slice(&remainder_frames.to_be_bytes());
    for (pkt, &frames) in audio_packets.iter().zip(pkt_frames.iter()) {
        write_caf_varint(&mut pakt, pkt.len() as u64);
        if constant_fpp == 0 {
            write_caf_varint(&mut pakt, frames as u64);
        }
    }
    write_chunk(&mut out, b"pakt", &pakt);

    // `data` chunk: 4-byte mEditCount (0) + raw Opus packets
    out.extend_from_slice(b"data");
    out.extend_from_slice(&((4 + total_audio_bytes) as i64).to_be_bytes());
    out.extend_from_slice(&0u32.to_be_bytes());
    for pkt in audio_packets {
        out.extend_from_slice(pkt);
    }

    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn make_ogg_page(
        header_type: u8,
        granule: i64,
        serial: u32,
        seq: u32,
        packets: &[&[u8]],
    ) -> Vec<u8> {
        let mut segs = Vec::new();
        let mut body = Vec::new();
        for pkt in packets {
            let mut rem = pkt.len();
            while rem >= 255 {
                segs.push(255u8);
                rem -= 255;
            }
            segs.push(rem as u8);
            body.extend_from_slice(pkt);
        }
        let mut page = Vec::new();
        page.extend_from_slice(b"OggS");
        page.push(0); // version
        page.push(header_type);
        page.extend_from_slice(&granule.to_le_bytes());
        page.extend_from_slice(&serial.to_le_bytes());
        page.extend_from_slice(&seq.to_le_bytes());
        page.extend_from_slice(&0u32.to_le_bytes()); // checksum placeholder
        page.push(segs.len() as u8);
        page.extend_from_slice(&segs);
        page.extend_from_slice(&body);
        page
    }

    #[test]
    fn remux_minimal_ogg_opus_to_caf() {
        // OpusHead: mono, pre_skip=312, 48000 Hz
        let mut head = Vec::new();
        head.extend_from_slice(b"OpusHead");
        head.push(1); // version
        head.push(1); // mono
        head.extend_from_slice(&312u16.to_le_bytes());
        head.extend_from_slice(&48000u32.to_le_bytes());
        head.extend_from_slice(&0i16.to_le_bytes());
        head.push(0); // mapping family

        let mut tags = Vec::new();
        tags.extend_from_slice(b"OpusTags");
        tags.extend_from_slice(&0u32.to_le_bytes());
        tags.extend_from_slice(&0u32.to_le_bytes());

        // 11 silent 20ms CELT FB mono packets (config=31 -> 960 frames)
        let pkt = [0xF8u8, 0xFF, 0xFE];
        let mut ogg = Vec::new();
        ogg.extend_from_slice(&make_ogg_page(0x02, 0, 42, 0, &[&head]));
        ogg.extend_from_slice(&make_ogg_page(0x00, 0, 42, 1, &[&tags]));
        let pkts: Vec<&[u8]> = vec![&pkt; 11];
        ogg.extend_from_slice(&make_ogg_page(0x04, 9912, 42, 2, &pkts));

        let caf = ogg_opus_to_caf(&ogg).expect("remux should succeed");
        assert_eq!(&caf[0..8], b"caff\x00\x01\x00\x00");
        assert_eq!(&caf[8..12], b"desc");
        // Verify valid_frames = 9912 - 312 = 9600, remainder = 11*960 - 9912 = 648
        let pakt_pos = caf.windows(4).position(|w| w == b"pakt").unwrap();
        let valid = i64::from_be_bytes(caf[pakt_pos + 20..pakt_pos + 28].try_into().unwrap());
        let priming = i32::from_be_bytes(caf[pakt_pos + 28..pakt_pos + 32].try_into().unwrap());
        let rem = i32::from_be_bytes(caf[pakt_pos + 32..pakt_pos + 36].try_into().unwrap());
        assert_eq!(valid, 9600);
        assert_eq!(priming, 312);
        assert_eq!(rem, 648);
    }
}
