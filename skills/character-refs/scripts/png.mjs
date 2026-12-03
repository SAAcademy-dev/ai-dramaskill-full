// PNG의 최소 읽기 및 쓰기: 읽기 크기, 픽셀 디코딩, iTXt 플래그 쓰기/읽기. 노드 표준 라이브러리만 사용하세요.
//
// 직접 작성해야 하는 이유: 이 기술에는 종속성이 전혀 필요하지 않습니다. 검사문에는 크기와 4픽셀만 필요하고 로고에는 텍스트 블록만 필요합니다.
// 이미지 라이브러리가 필요하지 않습니다. 8비트 깊이의 비인터레이스 PNG만 지원합니다. 세 가지 렌더링 서비스 모두 이를 제공합니다.
// 다른 형식을 발견하면 "확인할 수 없습니다"라고 말하고 추측하지 마세요.

import { deflateSync, inflateSync } from 'node:zlib';

const SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

export function crc32(buf) {
  let c = 0xffffffff;
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

export const isPng = (buf) => buf.length > 8 && buf.subarray(0, 8).equals(SIG);

/** 블록 단위로 트래버스: [{type, data, start, end}], end는 이 블록 뒤의 오프셋입니다(CRC 포함).*/
export function chunks(buf) {
  if (!isPng(buf)) throw new Error('PNG 파일이 아닙니다');
  const out = [];
  let off = 8;
  while (off + 12 <= buf.length) {
    const len = buf.readUInt32BE(off);
    if (len > buf.length - off - 12) throw new Error('PNG 데이터 블록이 잘렸습니다');
    const type = buf.toString('ascii', off + 4, off + 8);
    out.push({ type, data: buf.subarray(off + 8, off + 8 + len), start: off, end: off + 12 + len });
    off += 12 + len;
    if (type === 'IEND') break;
  }
  return out;
}

export function pngInfo(buf) {
  const ihdr = chunks(buf).find((c) => c.type === 'IHDR');
  if (!ihdr) throw new Error('PNG에 IHDR이 없습니다');
  const d = ihdr.data;
  return { width: d.readUInt32BE(0), height: d.readUInt32BE(4), depth: d[8], colorType: d[9], interlace: d[12] };
}

function chunk(type, data) {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(data.length, 0);
  head.write(type, 4, 'ascii');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), data])), 0);
  return Buffer.concat([head, data, crc]);
}

/**
 * 흰색 배경에 투명도가 있는 PNG이며 불투명 RGB(8비트)로 저장됩니다.
 * GPT(codex)로 생성된 이미지는 배경이 투명합니다. 이미지 보기 소프트웨어는 흰색 배경을 표시하지만 실제 픽셀은 투명한 검정색입니다.
 * 비디오 모델을 얻을 때 배경이 어떻게 처리될지는 확실하지 않습니다. 참조 이미지는 항상 단색 흰색 배경으로 저장됩니다.
 * 투명도 없음, 모두 불투명하거나 8비트 비인터레이스(디인터레이스 불가)인 투명도 채널은 변경되지 않고 반환됩니다.
 */
export function flattenAlpha(buf) {
  if (!isPng(buf)) return { buf, changed: false };
  const { colorType } = pngInfo(buf);
  if (colorType !== 4 && colorType !== 6) return { buf, changed: false };
  const img = decode(buf);
  if (!img) return { buf, changed: false };
  const { width: w, height: h, bpp, px } = img;
  // 투명도 채널이 있지만 각 픽셀이 불투명합니다(Qwen은 그렇습니다): 유지 그대로, 파일에 대한 변경 사항 없음, 메모 없음
  let anyClear = false;
  for (let i = bpp - 1; i < px.length; i += bpp) if (px[i] < 255) { anyClear = true; break; }
  if (!anyClear) return { buf, changed: false };
  const stride = w * 3;
  const raw = Buffer.alloc(h * (stride + 1));
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * bpp, o = y * (stride + 1) + 1 + x * 3;
      const a = px[i + bpp - 1] / 255;
      const [r, g, b] = bpp === 2 ? [px[i], px[i], px[i]] : [px[i], px[i + 1], px[i + 2]];
      raw[o] = Math.round(r * a + 255 * (1 - a)); raw[o + 1] = Math.round(g * a + 255 * (1 - a)); raw[o + 2] = Math.round(b * a + 255 * (1 - a));
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  return { buf: Buffer.concat([SIG, chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]), changed: true };
}

/**
 * iTXt(UTF-8 텍스트 블록)를 작성합니다. 로고에 한자 이름이 있고, tEXt는 Latin-1만 허용하므로 iTXt를 사용합니다.
 * 동일한 키워드가 이미 존재하는 경우 해당 키워드를 교체하여 IEND 앞에 삽입하세요.
 */
export function withText(buf, entries) {
  const kept = chunks(buf).filter((c) => !(c.type === 'iTXt' && Object.hasOwn(entries, c.data.toString('latin1', 0, c.data.indexOf(0)))));
  const iend = kept.findIndex((c) => c.type === 'IEND');
  const parts = [SIG];
  kept.forEach((c, i) => {
    if (i === iend) {
      for (const [k, v] of Object.entries(entries)) {
        // 키워드\0 압축 플래그 0, 압축 방법 0, 언어 태그 \0, 번역 \0, 텍스트(UTF-8)
        parts.push(chunk('iTXt', Buffer.concat([Buffer.from(k, 'latin1'), Buffer.from([0, 0, 0, 0, 0]), Buffer.from(String(v), 'utf8')])));
      }
    }
    parts.push(buf.subarray(c.start, c.end));
  });
  return Buffer.concat(parts);
}

export function readText(buf) {
  const out = {};
  for (const c of chunks(buf)) {
    if (c.type !== 'iTXt') continue;
    const k = c.data.indexOf(0);
    const key = c.data.toString('latin1', 0, k);
    // 압축 플래그, 압축 방법을 건너뛰고 \0으로 끝나는 언어 태그와 번역 문자열을 건너뜁니다.
    let p = k + 3;
    p = c.data.indexOf(0, p) + 1;
    p = c.data.indexOf(0, p) + 1;
    out[key] = c.data.toString('utf8', p);
  }
  return out;
}

/** RGB(A) 픽셀을 해결합니다. 8비트 깊이, 비인터레이스만 지원됩니다. 그렇지 않으면 null이 반환됩니다(게이트는 이를 명시적으로 건너뜁니다).*/
export function decode(buf) {
  const info = pngInfo(buf);
  const bpp = { 0: 1, 2: 3, 4: 2, 6: 4 }[info.colorType];
  if (info.depth !== 8 || !bpp || info.interlace) return null;
  const { width: w, height: h } = info;
  const stride = w * bpp;
  const expected = h * (stride + 1);
  if (!expected || expected > 256 * 1024 * 1024) throw new Error('PNG 픽셀 크기를 확인하세요');
  const raw = inflateSync(Buffer.concat(chunks(buf).filter((c) => c.type === 'IDAT').map((c) => c.data)), { maxOutputLength: expected });
  if (raw.length !== expected) throw new Error('PNG에 필요한 픽셀 데이터가 없습니다');
  const px = Buffer.alloc(h * stride);
  let prev = Buffer.alloc(stride);
  for (let y = 0; y < h; y++) {
    const f = raw[y * (stride + 1)];
    if (f > 4) throw new Error('PNG 픽셀 필터가 잘못됐습니다');
    const line = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    const out = px.subarray(y * stride, (y + 1) * stride);
    for (let x = 0; x < stride; x++) {
      const a = x >= bpp ? out[x - bpp] : 0;
      const up = prev[x];
      const c = x >= bpp ? prev[x - bpp] : 0;
      const p = a + up - c;
      const pa = Math.abs(p - a), pb = Math.abs(p - up), pc = Math.abs(p - c);
      const pred = [0, a, up, (a + up) >> 1, pa <= pb && pa <= pc ? a : pb <= pc ? up : c][f];
      out[x] = (line[x] + pred) & 255;
    }
    prev = out;
  }
  return { width: w, height: h, bpp, px };
}

/** 단색 RGB PNG 생성 - 자체 테스트용으로만 사용되며 자리 표시자 이미지를 호출하는 데도 편리합니다.*/
export function solidPng(w, h, rgb = [255, 255, 255], paint = null) {
  const stride = w * 3;
  const raw = Buffer.alloc(h * (stride + 1));
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const [r, g, b] = paint ? paint(x, y) : rgb;
      const i = y * (stride + 1) + 1 + x * 3;
      raw[i] = r; raw[i + 1] = g; raw[i + 2] = b;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([SIG, chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
