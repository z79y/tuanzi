/**
 * BlobSkin 场景图冒烟单测:PetSkin 接口、五官结构与形态渲染
 * @author ZHANGYU1507
 * @date 2026-09-18
 */
import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { newPet, PET_ACTION_IDS, PetActionId } from '@tuanzi/core';
import {
  BlobSkin, THINK_ORBIT_RADIUS, THINK_ORBIT_PERIOD,
  SQUEEZE_SCALE_Y, SQUEEZE_BULGE,
  HOVER_TILT_RAD, COMMEMORATE_SECONDS, COMPANION_AURA_EXTENT, ACTION_BUBBLE_SECONDS, SPIN_SECONDS,
} from '../src/blob-skin';
import { STAGE_PROFILES } from '../src/expression';

describe('BlobSkin 视口入镜(80×80 方窗不裁切本体)', () => {
  // 相机(main.ts):fov45 / z=3.2 → z=0 处可见半高 ≈ 1.325;视口正方,水平=垂直同约束
  const HALF_H = 3.2 * Math.tan((45 / 2) * (Math.PI / 180));
  // update() 的瞬时放大上界:果冻抖动仅作用 x/z(1.04),呼吸全轴(1.03), squash 上界=1(饱食 100);
  // 进化/升级脉冲(×1.35)是 1 秒内的庆祝瞬态,不参与常驻入镜约束
  const MAX_EXTENT = 1.04 * 1.03;
  it.each(Object.entries(STAGE_PROFILES))('%s 形态:满饱食本体与角尖完整入镜,不顶格裁成方', (_stage, p) => {
    const bodyR = p.size * MAX_EXTENT;
    expect(bodyR).toBeLessThan(HALF_H * 0.97); // 留 3% 安全边
    if (p.hasHorns) {
      // 角尖:基准 y0.85 + 锥高半 0.2,随 group scale(size×squash×呼吸)放大
      const hornTip = (0.85 + 0.2) * p.size * 1.03;
      expect(hornTip).toBeLessThan(HALF_H);
    }
  });
  it.each(Object.entries(STAGE_PROFILES))('%s 形态:捏压微鼓也不顶格(REQ-008)', (_stage, p) => {
    // 捏是往下压(垂直缩到 SQUEEZE_SCALE_Y,安全),水平微鼓 SQUEEZE_BULGE 需复算横向约束
    const squeezedR = p.size * MAX_EXTENT * SQUEEZE_BULGE;
    expect(squeezedR).toBeLessThan(HALF_H * 0.97);
  });
  it.each(Object.entries(STAGE_PROFILES))('%s 形态:同行光环连同捏压微鼓也不破 80×80 视口(REQ-015)', (_stage, p) => {
    const auraR = COMPANION_AURA_EXTENT * p.size * 1.03 * SQUEEZE_BULGE;
    expect(auraR).toBeLessThan(HALF_H * 0.97);
  });
});

describe('BlobSkin 捏压解压(REQ-008:捏扁 → 松手回弹 → 捏晕晃)', () => {
  const dango = () => ({ ...newPet('x', 0), stage: 'dango' as const });

  it('捏住:身体压扁(scaleY 明显低于 scaleX)且双眼挤闭', () => {
    const skin = new BlobSkin();
    skin.render(dango());
    skin.setSqueezing(true);
    for (let i = 0; i < 60; i++) skin.update(1 / 60); // ~1s 捏到位
    expect(skin.group.scale.y).toBeLessThan(skin.group.scale.x * (SQUEEZE_SCALE_Y + 0.1));
    expect((skin as any).eyeL.scale.y).toBeLessThanOrEqual(0.06); // >_< 挤成线
  });

  it('松手:弹簧过冲(出现过 scaleY > scaleX 的拉高帧)后回稳归圆', () => {
    const skin = new BlobSkin();
    skin.render(dango());
    skin.setSqueezing(true);
    for (let i = 0; i < 60; i++) skin.update(1 / 60);
    skin.setSqueezing(false);
    let overshot = false;
    for (let i = 0; i < 240; i++) {
      skin.update(1 / 60);
      if (skin.group.scale.y > skin.group.scale.x * 1.02) overshot = true; // 果冻回弹拉高
    }
    expect(overshot).toBe(true);
    expect(Math.abs(skin.group.scale.y - skin.group.scale.x)).toBeLessThan(0.05); // 回稳归圆
  });

  it('playDizzy:晕眩期身体左右晃(rotation.z 非 0),播完归 0', () => {
    const skin = new BlobSkin();
    skin.render(dango());
    skin.playDizzy();
    let wobbled = false;
    for (let i = 0; i < 30; i++) { // 前 0.5s 内必有晃动
      skin.update(1 / 60);
      if (Math.abs(skin.group.rotation.z) > 0.02) wobbled = true;
    }
    expect(wobbled).toBe(true);
    for (let i = 0; i < 120; i++) skin.update(1 / 60); // 播完
    expect(Math.abs(skin.group.rotation.z)).toBeLessThan(0.001);
  });

  it('不捏不晕时:rotation.z 恒 0,scale 各帧一致(回归:不影响常态)', () => {
    const skin = new BlobSkin();
    skin.render(dango());
    for (let i = 0; i < 30; i++) skin.update(1 / 60);
    expect(skin.group.rotation.z).toBe(0);
  });
});

describe('BlobSkin(场景图冒烟)', () => {
  it('实现 PetSkin:有 id/stages/render/play,场景含身体+五官+双角+同行光环、绿测印记与吐泡泡道具', () => {
    const skin = new BlobSkin();
    expect(skin.id).toBe('blob');
    expect(skin.stages).toEqual(['droplet', 'dango', 'beast']);
    expect(skin.group.children.length).toBe(13);
  });
  it('render(gone) 不隐身:饿扁趴着——多帧后压扁贴底(scaleY≈0.4×体型,摊开 1.0);render(饿扁) 缩小体型', () => {
    const skin = new BlobSkin();
    // NOTE: 用 dango(size=1)隔离 squash 语义,避免阶段体型倍率干扰断言
    skin.render({ ...newPet('x', 0), gone: true, satiety: 0, stage: 'dango' });
    expect(skin.group.visible).toBe(true); // 饿扁设计:本体常显,不再隐藏换纸条
    for (let i = 0; i < 120; i++) skin.update(1 / 60); // flat lerp 收敛(~2s)
    // 压扁:scaleY ≈ squash0.7 × 0.4 ≈ 0.28(呼吸 ±0.015)
    expect(skin.group.scale.y).toBeGreaterThan(0.2);
    expect(skin.group.scale.y).toBeLessThan(0.45);
    // 不摊开(定稿 spread=1.0):scaleX 维持体型
    expect(skin.group.scale.x).toBeCloseTo(0.7, 1);
    // 贴底下沉(不悬空)
    expect(skin.group.position.y).toBeLessThan(-0.3);
    expect(skin.group.position.y).toBeGreaterThan(-0.6);
  });
  it('happy 连续两跳:第一次落地后自动续第二跳，避免短反馈难以察觉', () => {
    const skin = new BlobSkin();
    skin.play('happy');
    expect((skin as any).pendingHops).toBe(1);
    let secondJump = false;
    let landedTwice = false;
    for (let i = 0; i < 120; i++) {
      skin.update(1 / 60);
      if ((skin as any).pendingHops === 0 && (skin as any).vy > 0) secondJump = true;
      if (secondJump && (skin as any).vy === 0) {
        landedTwice = true;
        break;
      }
    }
    expect(secondJump).toBe(true);
    expect(landedTwice).toBe(true);
  });
  it('sad 立即垂头闭眼并轻轻压扁，不等待气泡文案；播完恢复常态', () => {
    const skin = new BlobSkin();
    skin.render({ ...newPet('x', 0), stage: 'dango', mood: 50 });
    skin.play('sad');
    let bowed = false;
    let squashed = false;
    let closedEyes = false;
    let frowned = false;
    for (let i = 0; i < 60; i++) {
      skin.update(1 / 60);
      if (skin.group.rotation.x > 0.15) bowed = true;
      if (skin.group.scale.y < skin.group.scale.x * 0.9) squashed = true;
      if ((skin as any).eyeL.scale.y < 0.2) closedEyes = true;
      if ((skin as any).mouth.rotation.z < 0.1) frowned = true;
    }
    expect(bowed).toBe(true);
    expect(squashed).toBe(true);
    expect(closedEyes).toBe(true);
    expect(frowned).toBe(true);
    for (let i = 0; i < 90; i++) skin.update(1 / 60);
    expect(Math.abs(skin.group.rotation.x)).toBeLessThan(0.001);
    expect(Math.abs(skin.group.scale.y - skin.group.scale.x)).toBeLessThan(0.001);
    expect((skin as any).eyeL.scale.y).toBeGreaterThan(0.9);
    expect((skin as any).mouth.rotation.z).toBe(Math.PI);
  });
  it('微笑与撇嘴围绕同一视觉中心翻转，不把嘴拱向眼睛', () => {
    const skin = new BlobSkin();
    const mouth = (skin as any).mouth as THREE.Mesh;
    /** 返回当前表情下嘴部包围盒的中心高度（group 局部场景单位）。 */
    const mouthCenterY = (mood: number): number => {
      skin.render({ ...newPet('x', 0), stage: 'dango', mood });
      mouth.geometry.computeBoundingBox();
      mouth.updateMatrix();
      return mouth.geometry.boundingBox!.clone()
        .applyMatrix4(mouth.matrix)
        .getCenter(new THREE.Vector3()).y;
    };
    expect(mouthCenterY(20)).toBeCloseTo(mouthCenterY(80), 6);
  });
  it('常态微笑与眼睛之间保留清晰间距', () => {
    const skin = new BlobSkin();
    skin.render({ ...newPet('x', 0), stage: 'dango', mood: 80 });
    const eye = (skin as any).eyeL as THREE.Mesh;
    const mouth = (skin as any).mouth as THREE.Mesh;
    eye.geometry.computeBoundingBox();
    mouth.geometry.computeBoundingBox();
    eye.updateMatrix();
    mouth.updateMatrix();
    const eyeBox = eye.geometry.boundingBox!.clone().applyMatrix4(eye.matrix);
    const mouthBox = mouth.geometry.boundingBox!.clone().applyMatrix4(mouth.matrix);
    expect(eyeBox.min.y - mouthBox.max.y).toBeGreaterThanOrEqual(0.12);
  });
  it('常态呼吸约 4.5 秒一轮，嘴不随本体快速起伏', () => {
    const skin = new BlobSkin();
    skin.render({ ...newPet('x', 0), stage: 'dango', mood: 50, satiety: 100 });
    skin.update(0);
    const baseScale = skin.group.scale.x;
    skin.update(2);
    expect(skin.group.scale.x).toBeGreaterThan(baseScale);
    skin.update(2 * Math.PI / 1.4 - 2);
    expect(skin.group.scale.x).toBeCloseTo(baseScale, 6);
  });
  it('revive 后 flat 归 0:饼鼓回球,各轴一致且回到地面', () => {
    const skin = new BlobSkin();
    skin.render({ ...newPet('x', 0), gone: true, satiety: 0, stage: 'dango' });
    for (let i = 0; i < 120; i++) skin.update(1 / 60);
    skin.render({ ...newPet('x', 0), gone: false, satiety: 50, stage: 'dango' });
    for (let i = 0; i < 120; i++) skin.update(1 / 60);
    expect(Math.abs(skin.group.scale.y - skin.group.scale.x)).toBeLessThan(0.05);
    expect(Math.abs(skin.group.position.y)).toBeLessThan(0.05);
  });
  it('play(happy/eat/revive) 触发上跳;未知指令不崩', () => {
    const skin = new BlobSkin();
    skin.play('happy');
    skin.update(0.05); // 行为断言:注入上跳速度后,下一帧位置应离地
    expect(skin.group.position.y).toBeGreaterThan(0);
    expect(() => skin.play('sleep')).not.toThrow();
  });
  it('render 水滴:嘴隐藏、体型缩小;巨兽:角可见、发光', () => {
    const skin = new BlobSkin();
    const base = newPet('x', 0);
    skin.render({ ...base, stage: 'droplet' });
    expect((skin as any).mouth.visible).toBe(false);
    skin.render({ ...base, stage: 'beast' });
    expect((skin as any).mouth.visible).toBe(true);
    expect((skin as any).hornL.visible).toBe(true);
  });

  it('play(evolve) 进入形变脉冲;play(levelup) 短脉冲', () => {
    const skin = new BlobSkin();
    skin.play('evolve');
    expect(skin.morphing).toBe(true);
    // levelup 短脉冲:morphT=0.5(evolve 长脉冲为 1)
    const s2 = new BlobSkin();
    s2.play('levelup');
    expect(s2.morphing).toBe(true);
    expect((s2 as any).morphT).toBe(0.5);
    // evolve 进行中调 levelup 不截断:morphT 取 max(1, 0.5)=1
    skin.play('levelup');
    expect((skin as any).morphT).toBe(1);
  });
});

describe('BlobSkin REQ-018 十项动作库', () => {
  const activeFlag: Record<PetActionId, string> = {
    spin: 'spinT', backflip: 'backflipT', happy: 'pendingHops', sad: 'sadT', wiggle: 'wiggleT',
    bow: 'commemorateT', dance: 'spinT', shy: 'shyT', sneeze: 'sneezeT', bubble: 'actionBubbleT',
  };

  it.each(PET_ACTION_IDS)('%s 可由统一动作入口播放，并在结束后清除旋转与临时道具', (action) => {
    const skin = new BlobSkin();
    skin.render({ ...newPet('x', 0), stage: 'dango', mood: 50 });
    skin.playAction(action);
    expect((skin as any)[activeFlag[action]]).toBeGreaterThan(0);
    if (action === 'dance') {
      expect((skin as any).pendingHops).toBe(1);
      expect((skin as any).wiggleT).toBeGreaterThan(0);
    }
    for (let i = 0; i < 180; i++) skin.update(1 / 60);
    expect(Math.abs(skin.group.rotation.x)).toBeLessThan(0.001);
    expect(Math.abs(skin.group.rotation.y)).toBeLessThan(0.001);
    expect(Math.abs(skin.group.rotation.z)).toBeLessThan(0.001);
    expect(skin.group.position.z).toBe(0);
    expect((skin as any).actionBubbles.every((bubble: any) => !bubble.visible)).toBe(true);
    expect(Number.isFinite(skin.group.scale.x + skin.group.scale.y + skin.group.scale.z)).toBe(true);
  });

  it('后空翻真的翻转超过半周；打喷嚏向前探头，二者结束都回正', () => {
    const flip = new BlobSkin();
    flip.playAction('backflip');
    for (let i = 0; i < 27; i++) flip.update(1 / 60);
    expect(flip.group.rotation.x).toBeLessThan(-3);
    for (let i = 0; i < 60; i++) flip.update(1 / 60);
    expect(flip.group.rotation.x).toBe(0);

    const sneeze = new BlobSkin();
    sneeze.playAction('sneeze');
    for (let i = 0; i < 24; i++) sneeze.update(1 / 60);
    expect(sneeze.group.position.z).toBeGreaterThan(0.05);
    for (let i = 0; i < 60; i++) sneeze.update(1 / 60);
    expect(sneeze.group.position.z).toBe(0);
  });

  it('连续吐出五颗不同颜色的泡泡，错峰漂移、柔和淡入淡出后全部消失', () => {
    expect(ACTION_BUBBLE_SECONDS).toBe(2.8);
    const skin = new BlobSkin();
    skin.playAction('bubble');
    for (let i = 0; i < 12; i++) skin.update(1 / 60);
    const bubbles = (skin as any).actionBubbles;
    expect(bubbles).toHaveLength(5);
    expect(new Set(bubbles.map((bubble: any) => bubble.material.color.getHex())).size).toBe(5);
    expect(bubbles[0].visible).toBe(true);
    expect(bubbles[0].material.opacity).toBeGreaterThan(0);
    const startYs = bubbles.map((bubble: any) => bubble.position.y);
    for (let i = 0; i < 24; i++) skin.update(1 / 60);
    const visible = bubbles.filter((bubble: any) => bubble.visible);
    expect(visible.length).toBeGreaterThanOrEqual(3);
    for (const bubble of visible) {
      const index = bubbles.indexOf(bubble);
      expect(bubble.position.y).toBeGreaterThan(startYs[index]);
    }
    for (let i = 0; i < Math.ceil(ACTION_BUBBLE_SECONDS * 60); i++) skin.update(1 / 60);
    for (const bubble of bubbles) {
      expect(bubble.visible).toBe(false);
      expect(bubble.material.opacity).toBe(0);
    }
  });
});

describe('BlobSkin REQ-015 同行外观与纪念动作', () => {
  it('PetSkin.render 接收奖励外观：光环随 ID 显示，绿测印记始终隐藏', () => {
    const skin = new BlobSkin();
    const beast = { ...newPet('x', 0), stage: 'beast' as const, level: 15 };
    skin.render(beast, { rewardIds: [] });
    expect((skin as any).companionAura.visible).toBe(false);
    expect((skin as any).greenTestMark.visible).toBe(false);

    skin.render(beast, { rewardIds: ['companion-aura', 'green-test-mark'] });
    expect((skin as any).companionAura.visible).toBe(true);
    expect((skin as any).greenTestMark.visible).toBe(false);

    skin.render(beast, { rewardIds: ['companion-aura'] });
    expect((skin as any).companionAura.visible).toBe(true);
    expect((skin as any).greenTestMark.visible).toBe(false);
  });

  it('光环由柔光、亮环与环绕星点组成，并具有连续明暗和轨道动效', () => {
    const skin = new BlobSkin();
    const beast = { ...newPet('x', 0), stage: 'beast' as const, level: 15 };
    skin.render(beast, { rewardIds: ['companion-aura'] });
    const aura = (skin as any).companionAura;
    expect(aura.children).toHaveLength(5);
    const [glow, core, ...sparks] = aura.children;
    expect(glow.material.map).toBeInstanceOf(THREE.DataTexture);
    expect(glow.material.blending).toBe(THREE.AdditiveBlending);
    expect(glow.material.depthTest).toBe(false);
    expect(core.material.depthWrite).toBe(false);
    expect(core.material.depthTest).toBe(false);
    expect(core.material.blending).toBe(THREE.NormalBlending);
    expect(sparks).toHaveLength(3);
    sparks.forEach((spark: any) => {
      expect(spark.geometry).toBeInstanceOf(THREE.ShapeGeometry);
      expect(spark.material.depthTest).toBe(false);
      expect(spark.material.blending).toBe(THREE.NormalBlending);
    });

    skin.update(0.2);
    const positions = sparks.map((spark: any) => spark.position.clone());
    const coreOpacity = core.material.opacity;
    const glowOpacity = glow.material.opacity;
    for (let i = 0; i < 30; i++) skin.update(1 / 60);
    expect(core.material.opacity).not.toBe(coreOpacity);
    expect(glow.material.opacity).not.toBe(glowOpacity);
    sparks.forEach((spark: any, index: number) => {
      expect(spark.position.distanceTo(positions[index])).toBeGreaterThan(0.1);
      expect(spark.material.opacity).toBeGreaterThan(0);
      expect(spark.material.opacity).toBeLessThanOrEqual(1);
    });
  });

  it.each(['droplet', 'dango', 'beast'] as const)('%s 形态 commemorate 纪念动作：鞠躬跳起，播完恢复', (stage) => {
    const skin = new BlobSkin();
    skin.render({ ...newPet('x', 0), stage, level: stage === 'beast' ? 15 : 0 });
    skin.play('commemorate');
    expect((skin as any).commemorateT).toBe(COMMEMORATE_SECONDS);
    let bowed = false;
    let jumped = false;
    for (let i = 0; i < 30; i++) {
      skin.update(1 / 60);
      if (Math.abs(skin.group.rotation.x) > 0.05) bowed = true;
      if (skin.group.position.y > 0) jumped = true;
    }
    expect(bowed).toBe(true);
    expect(jumped).toBe(true);
    for (let i = 0; i < 120; i++) skin.update(1 / 60);
    expect((skin as any).commemorateT).toBe(0);
    expect(Math.abs(skin.group.rotation.x)).toBeLessThan(0.001);
  });
});

describe('BlobSkin.setThinking(本体思考态:眼珠转圈 + 眨眼暂停)', () => {
  it('on:双眼沿圆轨道同相同速转(两时间点位置按圆轨迹变化);off:恢复基准眼位', () => {
    const skin = new BlobSkin();
    skin.setThinking(true);
    skin.update(0.2); // t=0.2
    const eyeL = (skin as any).eyeL;
    const eyeR = (skin as any).eyeR;
    const a1 = (0.2 * 2 * Math.PI) / THINK_ORBIT_PERIOD;
    expect(eyeL.position.x).toBeCloseTo(-0.32 + Math.cos(a1) * THINK_ORBIT_RADIUS, 6);
    expect(eyeL.position.y).toBeCloseTo(0.15 + Math.sin(a1) * THINK_ORBIT_RADIUS, 6);
    // 同相同速:右眼吃同一偏移
    expect(eyeR.position.x).toBeCloseTo(0.32 + Math.cos(a1) * THINK_ORBIT_RADIUS, 6);
    expect(eyeR.position.y).toBeCloseTo(eyeL.position.y, 6);
    skin.update(0.35); // t=0.55,相位推进
    const a2 = (0.55 * 2 * Math.PI) / THINK_ORBIT_PERIOD;
    expect(eyeL.position.x).toBeCloseTo(-0.32 + Math.cos(a2) * THINK_ORBIT_RADIUS, 6);
    expect(eyeL.position.y).toBeCloseTo(0.15 + Math.sin(a2) * THINK_ORBIT_RADIUS, 6);
    // off:回基准眼位(构造初值)
    skin.setThinking(false);
    expect(eyeL.position.x).toBeCloseTo(-0.32, 6);
    expect(eyeL.position.y).toBeCloseTo(0.15, 6);
    expect(eyeR.position.x).toBeCloseTo(0.32, 6);
  });

  it('思考中眨眼暂停(到期不眯眼);off 后恢复眨眼', () => {
    const skin = new BlobSkin();
    (skin as any).nextBlinkAt = -1; // 眨眼早已到期
    skin.setThinking(true);
    skin.update(0.01);
    const eyeL = (skin as any).eyeL;
    expect(eyeL.scale.y).toBeCloseTo(1, 6); // 保持睁开(NEUTRAL.eyeOpen),不眯
    skin.setThinking(false);
    skin.update(0.01); // 到期 blink 立即触发
    expect(eyeL.scale.y).toBeCloseTo(0.05, 6);
  });
});

describe('BlobSkin 趣味动画(REQ-009:跟随/转圈/歪头害羞/闲置小动作/打瞌睡)', () => {
  const dango = () => ({ ...newPet('x', 0), stage: 'dango' as const });
  const eyeLX = (s: BlobSkin) => (s as any).eyeL.position.x as number;

  it('setGaze:眼珠朝目标偏移,归零回中;lerp 平滑(首帧不到位)', () => {
    const skin = new BlobSkin();
    skin.render(dango());
    skin.setGaze(0.05, 0);
    skin.update(1 / 60);
    const first = eyeLX(skin);
    expect(first).toBeGreaterThan(-0.32); // 已向右
    expect(first).toBeLessThan(-0.32 + 0.03); // 但没一步到位
    for (let i = 0; i < 60; i++) skin.update(1 / 60);
    expect(eyeLX(skin)).toBeCloseTo(-0.32 + 0.05, 2);
    skin.setGaze(0, 0);
    for (let i = 0; i < 60; i++) skin.update(1 / 60);
    expect(eyeLX(skin)).toBeCloseTo(-0.32, 2);
  });

  it('被捏时跟随让位:眼珠保持基准位不回偏', () => {
    const skin = new BlobSkin();
    skin.render(dango());
    skin.setGaze(0.05, 0);
    skin.setSqueezing(true);
    for (let i = 0; i < 60; i++) skin.update(1 / 60);
    expect(Math.abs(eyeLX(skin) + 0.32)).toBeLessThan(0.005);
  });

  it('playSpin:绕 Y 轴转过半圈以上,播完归 0', () => {
    const skin = new BlobSkin();
    skin.render(dango());
    skin.playSpin();
    let maxY = 0;
    for (let i = 0; i < 60; i++) {
      skin.update(1 / 60);
      maxY = Math.max(maxY, Math.abs(skin.group.rotation.y));
    }
    expect(maxY).toBeGreaterThan(Math.PI);
    expect(skin.group.rotation.y).toBe(0);
  });

  it('旋转使用 smootherstep：四分之一进度位置符合零端点加速度的平滑曲线', () => {
    const skin = new BlobSkin();
    skin.playSpin();
    skin.update(SPIN_SECONDS / 4);
    const p = 0.25;
    const smoother = p * p * p * (p * (p * 6 - 15) + 10);
    expect(skin.group.rotation.y).toBeCloseTo(smoother * Math.PI * 2, 6);
  });

  it('setHoverTilt:歪头幅度 ≈0.12rad,回正归 0;反向反号', () => {
    const skin = new BlobSkin();
    skin.render(dango());
    skin.setHoverTilt(1);
    for (let i = 0; i < 90; i++) skin.update(1 / 60);
    expect(Math.abs(skin.group.rotation.z)).toBeGreaterThan(HOVER_TILT_RAD * 0.85);
    const sign = Math.sign(skin.group.rotation.z);
    skin.setHoverTilt(0);
    for (let i = 0; i < 90; i++) skin.update(1 / 60);
    expect(Math.abs(skin.group.rotation.z)).toBeLessThan(0.01);
    skin.setHoverTilt(-1);
    for (let i = 0; i < 90; i++) skin.update(1 / 60);
    expect(Math.sign(skin.group.rotation.z)).toBe(-sign);
  });

  it('playShy 第一帧从接近 0 开始摆动，不使用全局时间突然跳角度', () => {
    const skin = new BlobSkin();
    skin.playShy();
    skin.update(1 / 60);
    expect(Math.abs(skin.group.rotation.z)).toBeLessThan(0.005);
  });

  it('playShy:泛粉(r 上升)后恢复;期间有摇动', () => {
    const skin = new BlobSkin();
    skin.render(dango());
    const r0 = (skin as any).colorCur.r as number;
    let wobbled = false;
    skin.playShy();
    for (let i = 0; i < 30; i++) {
      skin.update(1 / 60);
      if (Math.abs(skin.group.rotation.z) > 0.01) wobbled = true;
    }
    expect(wobbled).toBe(true);
    expect((skin as any).colorCur.r).toBeGreaterThan(r0 + 0.1);
    for (let i = 0; i < 150; i++) skin.update(1 / 60); // 害羞结束并恢复
    expect((skin as any).colorCur.r).toBeLessThan(r0 + 0.05);
  });

  it('害羞颜色随动作进度一点一点泛红:首帧不跳色,整个渐入期单调加深', () => {
    const skin = new BlobSkin();
    skin.render(dango());
    const r0 = (skin as any).colorCur.r as number;
    const samples: number[] = [];
    skin.playShy();
    expect(skin.shying).toBe(true);
    for (let i = 0; i < 90; i++) {
      skin.update(1 / 60);
      samples.push((skin as any).colorCur.r as number);
    }
    expect(skin.shying).toBe(false);
    expect(samples[0]!).toBeLessThanOrEqual(r0 + 0.02);
    for (let i = 1; i < samples.length; i++) {
      expect(samples[i]!).toBeGreaterThanOrEqual(samples[i - 1]!);
      expect(samples[i]! - samples[i - 1]!).toBeLessThan(0.08);
    }
    expect(samples[89]!).toBeGreaterThan(samples[29]!);
  });

  it('playHop:小蹦两段(两次离地窗口)', () => {
    const skin = new BlobSkin();
    skin.render(dango());
    skin.playHop();
    let airborne = 0;
    let wasUp = false;
    for (let i = 0; i < 240; i++) {
      skin.update(1 / 60);
      const up = skin.group.position.y > 0.01;
      if (up && !wasUp) airborne++;
      wasUp = up;
    }
    expect(airborne).toBe(2);
  });

  it('playLook:眼珠先右后左再回中', () => {
    const skin = new BlobSkin();
    skin.render(dango());
    skin.playLook();
    let wentRight = false;
    let wentLeft = false;
    for (let i = 0; i < 120; i++) {
      skin.update(1 / 60);
      const x = eyeLX(skin) + 0.32;
      if (x > 0.02) wentRight = true;
      if (wentRight && x < -0.02) wentLeft = true;
    }
    expect(wentRight).toBe(true);
    expect(wentLeft).toBe(true);
    expect(Math.abs(eyeLX(skin) + 0.32)).toBeLessThan(0.01); // 回中
  });

  it('setSleepy:眼半闭 + 点头(rotation.x 有值);唤醒恢复睁眼', () => {
    const skin = new BlobSkin();
    skin.render(dango());
    skin.setSleepy(true);
    let nodded = false;
    for (let i = 0; i < 150; i++) { // 2.5s:覆盖一次 4s 点头的起段
      skin.update(1 / 60);
      if (skin.group.rotation.x > 0.05) nodded = true;
    }
    expect((skin as any).eyeL.scale.y).toBeLessThanOrEqual(0.46);
    expect(nodded).toBe(true);
    skin.setSleepy(false);
    skin.update(1 / 60);
    expect((skin as any).eyeL.scale.y).toBeCloseTo(1, 3);
  });
});
