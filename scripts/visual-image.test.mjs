/**
 * 真实桌面视觉 E2E 的像素分析测试：PNG 解码、团子位移与绿色印记。
 *
 * @author Claude
 * @date 2026-11-19
 */
import assert from 'node:assert/strict';
import { deflateSync } from 'node:zlib';
import { describe, it } from 'node:test';
import { analyzeJump, analyzeSad, countGreenMarkPixels, decodePng, measureBluePet } from './visual-image.mjs';

/** 写入一个 PNG chunk；解码器忽略 CRC，测试仅构造标准结构。 */
function chunk(type, data) {
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0);
  out.write(type, 4, 'ascii');
  data.copy(out, 8);
  return out;
}

/** 生成 8-bit RGBA、非隔行 PNG，避免测试依赖第三方图像库。 */
function makePng(width, height, pixels) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  const rows = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y += 1) {
    const start = y * (width * 4 + 1);
    rows[start] = 0;
    pixels.copy(rows, start + 1, y * width * 4, (y + 1) * width * 4);
  }
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(rows)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

/** 在透明底上放置一个蓝色矩形，模拟用户窗口里的团子主体。 */
function petFrame(centerY, withGreenMark = false, bodyHeight = 20) {
  const width = 80;
  const height = 80;
  const pixels = Buffer.alloc(width * height * 4);
  const paint = (x0, y0, x1, y1, rgba) => {
    for (let y = y0; y < y1; y += 1) {
      for (let x = x0; x < x1; x += 1) {
        const i = (y * width + x) * 4;
        pixels[i] = rgba[0]; pixels[i + 1] = rgba[1]; pixels[i + 2] = rgba[2]; pixels[i + 3] = 255;
      }
    }
  };
  const halfHeight = bodyHeight / 2;
  paint(20, centerY - halfHeight, 60, centerY + halfHeight, [154, 209, 255, 255]);
  if (withGreenMark) paint(55, centerY + 5, 60, centerY + 10, [98, 217, 139, 255]);
  return makePng(width, height, pixels);
}

describe('真实 PNG 解码与团子几何测量', () => {
  it('读取实际 RGBA 像素并计算蓝色主体中心', () => {
    const png = decodePng(petFrame(40));
    assert.equal(png.width, 80);
    assert.equal(png.height, 80);
    const pet = measureBluePet(png);
    assert.equal(pet.area, 800);
    assert.equal(pet.centerY, 40);
  });

  it('跳起后的中心 Y 减小，分析结果给出真实向上位移', () => {
    const before = [40, 41, 39].map((y) => measureBluePet(decodePng(petFrame(y))));
    const after = [40, 30, 35].map((y) => measureBluePet(decodePng(petFrame(y))));
    const jump = analyzeJump(before, after);
    assert.equal(jump.upwardPx, 10);
    assert.equal(jump.baselineRangePx, 2);
    assert.equal(jump.passed, true);
  });

  it('失败垂头后的真实主体高度收缩可识别，单纯跳起不能冒充失败动作', () => {
    const before = [40, 41, 39].map((y) => measureBluePet(decodePng(petFrame(y))));
    const sad = [20, 20, 15, 18].map((h) => measureBluePet(decodePng(petFrame(40, false, h))));
    const result = analyzeSad(before, sad);
    assert.equal(result.shrinkPx, 5);
    assert.equal(result.passed, true);

    const jumped = [40, 30, 35].map((y) => measureBluePet(decodePng(petFrame(y))));
    assert.equal(analyzeSad(before, jumped).passed, false);
  });
});

describe('绿测印记视觉识别', () => {
  it('有亮绿色小印记时计数，没有时为零', () => {
    assert.equal(countGreenMarkPixels(decodePng(petFrame(40, true))), 25);
    assert.equal(countGreenMarkPixels(decodePng(petFrame(40, false))), 0);
  });
});
