/**
 * 真实桌面截图的零依赖像素分析：PNG 解码、蓝色团子几何与绿测印记识别。
 * 支持 macOS screencapture 常见的 8-bit RGB / RGBA 非隔行 PNG 及全部五种行滤波。
 *
 * @author Claude
 * @date 2026-11-19
 */
import { inflateSync } from 'node:zlib';

const PNG_SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

/** Paeth 预测器，PNG 行滤波 type=4 使用。 */
function paeth(a, b, c) {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
}

/**
 * 解码一张 PNG 为 RGBA 像素。
 *
 * @param {Buffer} input PNG 文件内容
 * @returns {{width:number,height:number,data:Uint8Array}} 尺寸与 RGBA 字节数组
 * @throws 文件签名、位深、色彩类型或隔行方式不受支持时抛出
 */
export function decodePng(input) {
  if (!input.subarray(0, 8).equals(PNG_SIGNATURE)) throw new Error('不是合法 PNG 签名');
  const idat = [];
  let offset = 8;
  let width = 0;
  let height = 0;
  let channels = 0;
  while (offset < input.length) {
    const length = input.readUInt32BE(offset);
    const type = input.toString('ascii', offset + 4, offset + 8);
    const data = input.subarray(offset + 8, offset + 8 + length);
    if (type === 'IHDR') {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      const bitDepth = data[8];
      const colorType = data[9];
      if (bitDepth !== 8 || (colorType !== 2 && colorType !== 6) || data[12] !== 0) {
        throw new Error(`暂不支持的 PNG 格式: depth=${bitDepth}, color=${colorType}, interlace=${data[12]}`);
      }
      channels = colorType === 6 ? 4 : 3;
    } else if (type === 'IDAT') idat.push(data);
    else if (type === 'IEND') break;
    offset += length + 12;
  }
  if (!width || !height || !channels || idat.length === 0) throw new Error('PNG 缺少必要图像数据');
  const raw = inflateSync(Buffer.concat(idat));
  const stride = width * channels;
  const decoded = new Uint8Array(stride * height);
  let cursor = 0;
  for (let y = 0; y < height; y += 1) {
    const filter = raw[cursor];
    cursor += 1;
    const rowStart = y * stride;
    const priorStart = rowStart - stride;
    for (let x = 0; x < stride; x += 1) {
      const source = raw[cursor];
      cursor += 1;
      const left = x >= channels ? decoded[rowStart + x - channels] : 0;
      const up = y > 0 ? decoded[priorStart + x] : 0;
      const upLeft = y > 0 && x >= channels ? decoded[priorStart + x - channels] : 0;
      let predictor = 0;
      if (filter === 1) predictor = left;
      else if (filter === 2) predictor = up;
      else if (filter === 3) predictor = Math.floor((left + up) / 2);
      else if (filter === 4) predictor = paeth(left, up, upLeft);
      else if (filter !== 0) throw new Error(`未知 PNG 行滤波: ${filter}`);
      decoded[rowStart + x] = (source + predictor) & 0xff;
    }
  }
  const rgba = new Uint8Array(width * height * 4);
  for (let i = 0, j = 0; i < decoded.length; i += channels, j += 4) {
    rgba[j] = decoded[i];
    rgba[j + 1] = decoded[i + 1];
    rgba[j + 2] = decoded[i + 2];
    rgba[j + 3] = channels === 4 ? decoded[i + 3] : 255;
  }
  return { width, height, data: rgba };
}

/** 蓝色团子的连通区域，面积与位置均来自真实截图像素。 */
function blueComponents(png) {
  const { width, height, data } = png;
  const visited = new Uint8Array(width * height);
  const stack = new Int32Array(width * height);
  const components = [];
  const isBlue = (i) => {
    const p = i * 4;
    const r = data[p];
    const g = data[p + 1];
    const b = data[p + 2];
    return data[p + 3] > 0 && b > 120 && b - r > 25 && g - r > 5 && b >= g;
  };
  for (let start = 0; start < visited.length; start += 1) {
    if (visited[start] || !isBlue(start)) continue;
    let top = 0;
    let count = 1;
    let area = 0;
    let sumX = 0;
    let sumY = 0;
    let minY = height;
    let maxY = -1;
    stack[top++] = start;
    visited[start] = 1;
    while (top > 0) {
      const i = stack[--top];
      const x = i % width;
      const y = Math.floor(i / width);
      area += 1;
      sumX += x;
      sumY += y;
      minY = Math.min(minY, y);
      maxY = Math.max(maxY, y);
      const neighbors = [i - 1, i + 1, i - width, i + width];
      for (let n = 0; n < 4; n += 1) {
        const next = neighbors[n];
        if (next < 0 || next >= visited.length || visited[next]) continue;
        if (n === 0 && x === 0) continue;
        if (n === 1 && x === width - 1) continue;
        if (isBlue(next)) {
          visited[next] = 1;
          stack[top++] = next;
        }
      }
    }
    if (area >= 20 && area < width * height * 0.8) {
      components.push({ area, centerX: sumX / area, centerY: sumY / area, minY, maxY });
    }
  }
  return components;
}

/**
 * 测量真实截图中最大蓝色连通团子的几何位置。
 *
 * @param {{width:number,height:number,data:Uint8Array}} png decodePng 的结果
 * @returns {{area:number,centerX:number,centerY:number,minY:number,maxY:number}} 主体面积与像素坐标
 * @throws 画面中没有可识别的蓝色团子时抛出，不允许用空结果冒充通过
 */
export function measureBluePet(png) {
  const components = blueComponents(png);
  if (components.length === 0) throw new Error('截图中未识别到蓝色团子');
  components.sort((a, b) => b.area - a.area);
  const pet = components[0];
  return { ...pet, centerY: Math.round((pet.minY + pet.maxY + 1) / 2) };
}

/**
 * 比较事件前后真实帧，计算扣除基线波动前的向上位移与判定阈值。
 *
 * @param {Array<{centerY:number}>} before 事件前基线帧
 * @param {Array<{centerY:number}>} after 事件后连续帧
 * @returns {{upwardPx:number,baselineRangePx:number,thresholdPx:number,passed:boolean}} 像素测量与跳起结论
 */
export function analyzeJump(before, after) {
  if (before.length === 0 || after.length === 0) throw new Error('跳起分析需要事件前后截图');
  const beforeYs = before.map((frame) => frame.centerY).sort((a, b) => a - b);
  const middle = Math.floor(beforeYs.length / 2);
  const baseline = beforeYs.length % 2 === 0
    ? (beforeYs[middle - 1] + beforeYs[middle]) / 2
    : beforeYs[middle];
  const baselineRangePx = Math.max(...beforeYs) - Math.min(...beforeYs);
  const upwardPx = baseline - Math.min(...after.map((frame) => frame.centerY));
  const thresholdPx = Math.max(3, baselineRangePx + 3);
  return { upwardPx, baselineRangePx, thresholdPx, passed: upwardPx >= thresholdPx };
}

/**
 * 比较失败事件前后的主体高度，识别垂头轻压而非位置跳动。
 *
 * @param {Array<{minY:number,maxY:number}>} before 事件前基线帧
 * @param {Array<{minY:number,maxY:number}>} after 事件后连续帧
 * @returns {{shrinkPx:number,baselineRangePx:number,thresholdPx:number,passed:boolean}} 像素收缩与失败动作结论
 */
export function analyzeSad(before, after) {
  if (before.length === 0 || after.length === 0) throw new Error('失败动作分析需要事件前后截图');
  const heightOf = (frame) => frame.maxY - frame.minY + 1;
  const heights = before.map(heightOf).sort((a, b) => a - b);
  const middle = Math.floor(heights.length / 2);
  const baseline = heights.length % 2 === 0
    ? (heights[middle - 1] + heights[middle]) / 2
    : heights[middle];
  const baselineRangePx = Math.max(...heights) - Math.min(...heights);
  const shrinkPx = baseline - Math.min(...after.map(heightOf));
  const thresholdPx = Math.max(3, baselineRangePx + 3);
  return { shrinkPx, baselineRangePx, thresholdPx, passed: shrinkPx >= thresholdPx };
}

/**
 * 统计亮绿色印记像素；暗色桌面背景和团子的蓝色身体均不会命中。
 *
 * @param {{width:number,height:number,data:Uint8Array}} png decodePng 的结果
 * @returns {number} 命中绿测印记颜色阈值的像素数
 */
export function countGreenMarkPixels(png) {
  let count = 0;
  for (let i = 0; i < png.data.length; i += 4) {
    const r = png.data[i];
    const g = png.data[i + 1];
    const b = png.data[i + 2];
    if (png.data[i + 3] > 0 && g > 150 && g - r > 50 && g - b > 35 && r < 170 && b < 190) count += 1;
  }
  return count;
}
