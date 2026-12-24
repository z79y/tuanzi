/**
 * BlobSkin:参数化果冻团子——球体 + 正弦形变 + 独立五官网格,零美术资源
 * M3 起三形态:水滴(小/无嘴)/团子/巨兽(大/有角/发光),进化/升级播形变脉冲
 * @author ZHANGYU1507
 * @date 2026-09-19
 */
import * as THREE from 'three';
import { PetSkin, PetState, Reaction, EvolutionStage, PetAppearance, PetActionId } from '@tuanzi/core';
import { expressionFor, Expression, STAGE_PROFILES } from './expression';

/** 默认表情(首次 render 之前的兜底,按团子形态) */
const NEUTRAL: Expression = {
  eyeOpen: 1, mouthCurve: 0.3, squash: 1, color: 0x9ad1ff, flat: 0,
  profile: STAGE_PROFILES.dango,
};

/**
 * 饿扁趴着的形变参数(用户预览定稿):
 * 垂直压到 0.4(不摊平成纸,保留果冻厚度)、水平不摊开(1.0)、lerp 0.06 有机缓动。
 * 导出供单测复算。
 */
export const FLAT_SCALE_Y = 0.4;
export const FLAT_SPREAD = 1.0;
export const FLAT_LERP_ALPHA = 0.06;

/**
 * 思考态眼睛轨道参数(设计定稿:0.9s/圈、轨道半径 4.5px)。
 * 场景单位换算:相机 z=3.2 / fov45 下可见高约 2.65 单位 ↔ 画布 80px → ≈0.033 单位/px,
 * 4.5px ≈ 0.15 单位;导出供单测复算。
 */
export const THINK_ORBIT_RADIUS = 0.15;
export const THINK_ORBIT_PERIOD = 0.9;

/** 捏压形变(REQ-008 定稿):垂直压到 0.55、水平微鼓 1.04(视口安全由 blob-skin 入镜测试锁死) */
export const SQUEEZE_SCALE_Y = 0.55;
export const SQUEEZE_BULGE = 1.04;
/** 捏压跟手 lerp:~0.15s 到位(比饿扁的 0.06 快,按压要手感) */
const SQUEEZE_PRESS_ALPHA = 0.25;
/** 松手回弹弹簧(欠阻尼:过冲拉高一两下再归圆,果冻肉感);cur 弹簧期可短暂为负 */
const SQUEEZE_SPRING_K = 120;
const SQUEEZE_SPRING_C = 12;
/** 捏晕晃动:时长 1.2s、摆幅 0.18rad,线性衰减到 0 */
export const DIZZY_SECONDS = 1.2;
const DIZZY_SWAY_RAD = 0.18;

/** REQ-009 趣味动画参数(定稿): */
/** 双击转圈:0.6s 绕 Y 轴 360° 缓入缓出 */
export const SPIN_SECONDS = 0.6;
/** 悬停歪头幅度(rad,向光标侧倾) */
export const HOVER_TILT_RAD = 0.12;
/** 害羞:1.5s,泛粉色 + 小摇 */
export const SHY_SECONDS = 1.5;
const SHY_BLUSH = 0xffb6c1;
/** 东张西望:1.2s,眼珠左右看一个来回 */
export const LOOK_SECONDS = 1.2;
const LOOK_AMPLITUDE = 0.06;
/** 小蹦两段:初速/续跳速度(比 happy 跳 2.5 小,是「小动作」不是庆祝) */
const HOP_VY = 1.6;
const HOP_VY_NEXT = 1.4;
/** 常态呼吸角速度(rad/s):完整周期约 4.5s;饿扁时在此基础上减半。 */
const BREATHE_FREQ = 1.4;
/** 打瞌睡:眼半闭 0.45、呼吸变缓加深、每 4s 点头一次(1s 内起落 0.18rad) */
const SLEEPY_EYE_OPEN = 0.45;
const SLEEPY_BREATHE_AMP = 0.05;
const SLEEPY_BREATHE_FREQ = 0.8;
const SLEEPY_NOD_RAD = 0.18;
const SLEEPY_NOD_PERIOD = 4;

/** REQ-015 同行光环：细亮内环参数；柔光与星点共用 EXTENT 视口上界。 */
export const COMPANION_AURA_RADIUS = 0.995;
export const COMPANION_AURA_TUBE = 0.012;
/** 光环最大半径（场景单位）：包含柔光边缘及星点，随 group 缩放但不可突破 80×80 视口。 */
export const COMPANION_AURA_EXTENT = 1.035;
/** 柔光高斯带宽（场景单位）；边缘另做渐隐，避免透明纹理在窗口边界被硬切。 */
const COMPANION_AURA_GLOW_WIDTH = 0.026;
/** 三颗星点的内侧轨道半径、周期（秒）与各自半径（场景单位）；与亮环分开，稀疏慢转不盖过五官。 */
const COMPANION_AURA_SPARK_ORBIT = 0.78;
const COMPANION_AURA_SPARK_PERIOD = 12;
const COMPANION_AURA_SPARK_RADII = [0.072, 0.056, 0.064] as const;
/** 专注里程碑纪念动作时长(s)：一次鞠躬配合小跳，不扩大常驻体型。 */
export const COMMEMORATE_SECONDS = 1.2;
const COMMEMORATE_BOW_RAD = 0.28;
/** 失败反馈：1.6s 垂头闭眼并轻压本体；纯本地动画，不等异步大脑台词。 */
export const SAD_SECONDS = 1.6;
const SAD_BOW_RAD = 0.38;
/** REQ-018 后空翻/果冻摇摆/打喷嚏/吐泡泡的动画参数（秒、rad、场景单位）。 */
export const BACKFLIP_SECONDS = 0.9;
export const WIGGLE_SECONDS = 1.0;
const WIGGLE_RAD = 0.22;
export const SNEEZE_SECONDS = 0.8;
const SNEEZE_FORWARD = 0.18;
export const ACTION_BUBBLE_SECONDS = 2.8;
const ACTION_BUBBLE_LIFE = 1.8;
const ACTION_BUBBLE_STAGGER = 0.16;
const ACTION_BUBBLE_COLORS = [0xff9fcf, 0xffe38a, 0x9be7c4, 0x91d7ff, 0xc7b2ff] as const;
const ACTION_BUBBLE_DRIFT = [-0.2, 0.18, -0.1, 0.25, 0.02] as const;
const ACTION_BUBBLE_RADII = [0.11, 0.14, 0.09, 0.13, 0.1] as const;

/** 0～1 smootherstep：端点一阶、二阶导均为 0，旋转起停比普通 cubic 更柔和。 */
function smootherstep(p: number): number {
  const x = Math.min(1, Math.max(0, p));
  return x * x * x * (x * (x * 6 - 15) + 10);
}

/**
 * 生成同行光环的径向柔光纹理：亮带用高斯衰减，外缘 smootherstep 归零。
 * 纯 DataTexture 不依赖 DOM 或外部图片，Node 场景测试与真实 WebGL 使用同一套参数。
 * @returns 128×128 RGBA 纹理；RGB 为白色，透明度承载环状柔光
 */
function createCompanionAuraGlowTexture(): THREE.DataTexture {
  const size = 128;
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const wx = ((x + 0.5) / size - 0.5) * 2 * COMPANION_AURA_EXTENT;
      const wy = ((y + 0.5) / size - 0.5) * 2 * COMPANION_AURA_EXTENT;
      const radius = Math.hypot(wx, wy);
      const distance = Math.abs(radius - COMPANION_AURA_RADIUS);
      const gaussian = Math.exp(-0.5 * (distance / COMPANION_AURA_GLOW_WIDTH) ** 2);
      const edgeFade = smootherstep((COMPANION_AURA_EXTENT - radius) / 0.025);
      const offset = (y * size + x) * 4;
      data[offset] = data[offset + 1] = data[offset + 2] = 255;
      data[offset + 3] = Math.round(gaussian * edgeFade * 255);
    }
  }
  const texture = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  texture.minFilter = THREE.LinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.generateMipmaps = false;
  texture.needsUpdate = true;
  return texture;
}

/**
 * 创建四角星几何：四个长芒与四个短内凹点交替，80px 下也比圆钻更容易辨认。
 * @param radius 星尖外接半径（场景单位）
 * @returns 位于 XY 平面的四角星网格几何
 */
function createCompanionAuraSparkGeometry(radius: number): THREE.ShapeGeometry {
  const shape = new THREE.Shape();
  for (let i = 0; i < 8; i++) {
    const angle = Math.PI / 2 - i * Math.PI / 4;
    const r = i % 2 === 0 ? radius : radius * 0.18;
    const x = Math.cos(angle) * r;
    const y = Math.sin(angle) * r;
    if (i === 0) shape.moveTo(x, y);
    else shape.lineTo(x, y);
  }
  shape.closePath();
  return new THREE.ShapeGeometry(shape);
}

export class BlobSkin implements PetSkin {
  readonly id = 'blob';
  readonly stages: EvolutionStage[] = ['droplet', 'dango', 'beast'];

  readonly group = new THREE.Group();
  private readonly body: THREE.Mesh;
  private readonly eyeL: THREE.Mesh;
  private readonly eyeR: THREE.Mesh;
  private readonly mouth: THREE.Mesh;
  private readonly hornL: THREE.Mesh;
  private readonly hornR: THREE.Mesh;
  /** REQ-015 同行光环：径向柔光、细亮内环与三颗慢速星点；整体随奖励 ID 显隐。 */
  private readonly companionAura: THREE.Group;
  private readonly companionAuraGlow: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>;
  private readonly companionAuraCore: THREE.Mesh<THREE.TorusGeometry, THREE.MeshBasicMaterial>;
  private readonly companionAuraSparks: THREE.Mesh<THREE.ShapeGeometry, THREE.MeshBasicMaterial>[];
  /** 绿测印记保留场景占位但按用户裁决始终隐藏。 */
  private readonly greenTestMark: THREE.Mesh;
  /** REQ-018 五颗错峰彩色泡泡；共享动作时钟，各有颜色、漂移方向与大小。 */
  private readonly actionBubbles: THREE.Mesh[];
  private readonly basePositions: Float32Array;
  private expr: Expression = NEUTRAL;
  private t = 0;
  private blinkUntil = 0;
  private nextBlinkAt = 3;
  /** 上跳速度(play 注入,重力衰减) */
  private vy = 0;
  /** 进化/升级形变脉冲剩余秒数(>0 正在播) */
  private morphT = 0;
  /** 本体思考态:聊天等待回复期间双眼绕小圆轨道转圈(皮肤专属状态,不进 PetSkin 接口) */
  private thinking = false;
  /** 饿扁程度当前值(lerp 向 expr.flat 收敛;瘪下/鼓起都是 ~0.5s 有机过程,不生硬跳变) */
  private flatCur = 0;
  /** 捏压程度(REQ-008):0=圆,1=捏到位;松手后走欠阻尼弹簧,可短暂 <0(过冲拉高) */
  private squeezeCur = 0;
  private squeezeVel = 0;
  private squeezing = false;
  /** 捏晕晃动剩余秒数(>0 正在晃) */
  private dizzyT = 0;
  /** REQ-009 趣味动画状态: */
  /** 眼球跟随:目标/当前(lerp 平滑;抑制时目标归零回中) */
  private gazeTargetX = 0;
  private gazeTargetY = 0;
  private gazeX = 0;
  private gazeY = 0;
  /** 双击转圈剩余秒数(>0 正在转) */
  private spinT = 0;
  /** 悬停歪头:目标 -1/0/1 与当前值(lerp) */
  private tiltTarget = 0;
  private tiltCur = 0;
  /** 害羞剩余秒数(>0 正在害羞:泛粉 + 小摇) */
  private shyT = 0;
  /** 东张西望剩余秒数(>0 正在看;覆盖 gaze 目标) */
  private lookT = 0;
  /** 小蹦两下:落地后续跳次数 */
  private pendingHops = 0;
  /** 打瞌睡开关(深夜闲置) */
  private sleepyOn = false;
  /** 专注里程碑纪念动作剩余秒数；恢复存档不会写入该瞬态，因此不会重播。 */
  private commemorateT = 0;
  /** 失败垂头剩余秒数；瞬时反应只驻内存，重开桌面不补播旧失败。 */
  private sadT = 0;
  /** REQ-018 各动作剩余秒数；统一动作入口负责打断旧表演，避免姿态叠加。 */
  private backflipT = 0;
  private wiggleT = 0;
  private sneezeT = 0;
  private actionBubbleT = 0;
  /** 体色当前值(与 flat 同款 lerp,饿扁变灰蓝不跳色) */
  private readonly colorCur = new THREE.Color(NEUTRAL.color);
  /** 本轮害羞开始时的体色；渐入期间以此为基准逐帧插值，避免指数逼近造成首帧跳红。 */
  private readonly shyBaseColor = new THREE.Color(NEUTRAL.color);
  private readonly tmpColor = new THREE.Color();

  /** 是否正在播进化/升级脉冲(测试/调试用) */
  get morphing(): boolean { return this.morphT > 0; }
  /** 害羞动作进行中；主窗据此关闭 reaction 台词上屏，不影响必要确认交互。 */
  get shying(): boolean { return this.shyT > 0; }

  constructor() {
    const geo = new THREE.SphereGeometry(1, 32, 32);
    // NOTE: 存基准顶点,每帧在其上叠加正弦形变,避免误差累积
    this.basePositions = Float32Array.from(geo.attributes.position!.array);
    this.body = new THREE.Mesh(
      geo,
      new THREE.MeshStandardMaterial({ color: NEUTRAL.color, roughness: 0.4 }),
    );
    const eyeGeo = new THREE.SphereGeometry(0.09, 12, 12);
    const eyeMat = new THREE.MeshBasicMaterial({ color: 0x222222 });
    this.eyeL = new THREE.Mesh(eyeGeo, eyeMat);
    this.eyeR = new THREE.Mesh(eyeGeo.clone(), eyeMat);
    this.eyeL.position.set(-0.32, 0.15, 0.92);
    this.eyeR.position.set(0.32, 0.15, 0.92);
    // 嘴:半圆环,开口方向表达微笑/撇嘴
    const mouthGeo = new THREE.TorusGeometry(0.16, 0.03, 8, 16, Math.PI);
    // NOTE: 半圆环原点在弦中点;先下移半个外半径,让翻转轴通过视觉中心,避免撇嘴拱向眼睛。
    mouthGeo.translate(0, -(0.16 + 0.03) / 2, 0);
    this.mouth = new THREE.Mesh(
      mouthGeo,
      new THREE.MeshBasicMaterial({ color: 0x222222 }),
    );
    // NOTE: 嘴整体下移可为眼嘴留出清晰间距，避免 80px 窗口里笑嘴上沿贴近眼睛。
    this.mouth.position.set(0, -0.22, 0.95);
    this.mouth.rotation.z = Math.PI;
    // 巨兽的角:默认隐藏,render 按 stage 显示
    const hornGeo = new THREE.ConeGeometry(0.12, 0.4, 12);
    const hornMat = new THREE.MeshStandardMaterial({ color: 0xfff1a8 });
    this.hornL = new THREE.Mesh(hornGeo, hornMat);
    this.hornR = new THREE.Mesh(hornGeo, hornMat);
    this.hornL.position.set(-0.45, 0.85, 0);
    this.hornR.position.set(0.45, 0.85, 0);
    this.hornL.rotation.z = 0.35;
    this.hornR.rotation.z = -0.35;
    this.hornL.visible = this.hornR.visible = false;
    // NOTE: 光环不再用单根实心圆环冒充发光；纹理负责柔和光晕，细环保留辨识度，星点提供生命感。
    // 关闭深度测试是刻意的：本体果冻形变可膨胀到 1.04，若写进身体深度层，紧贴边缘的光环会整圈消失。
    // 亮环/星点用 Normal 保住暖金色；若也叠加到蓝色本体上会泛白，只有柔光层使用 Additive。
    this.companionAura = new THREE.Group();
    this.companionAuraGlow = new THREE.Mesh(
      new THREE.PlaneGeometry(COMPANION_AURA_EXTENT * 2, COMPANION_AURA_EXTENT * 2),
      new THREE.MeshBasicMaterial({
        map: createCompanionAuraGlowTexture(), color: 0xffc95e,
        transparent: true, opacity: 0.38, blending: THREE.AdditiveBlending,
        depthWrite: false, depthTest: false, toneMapped: false,
      }),
    );
    this.companionAuraCore = new THREE.Mesh(
      new THREE.TorusGeometry(COMPANION_AURA_RADIUS, COMPANION_AURA_TUBE, 8, 64),
      new THREE.MeshBasicMaterial({
        color: 0xffc85c, transparent: true, opacity: 0.9,
        blending: THREE.NormalBlending, depthWrite: false, depthTest: false, toneMapped: false,
      }),
    );
    this.companionAuraSparks = COMPANION_AURA_SPARK_RADII.map((radius, index) => {
      const spark = new THREE.Mesh(
        createCompanionAuraSparkGeometry(radius),
        new THREE.MeshBasicMaterial({
          color: index === 1 ? 0xfff3c4 : 0xffc85c, transparent: true, opacity: 0.8,
          blending: THREE.NormalBlending, depthWrite: false, depthTest: false, toneMapped: false,
        }),
      );
      const angle = index * Math.PI * 2 / COMPANION_AURA_SPARK_RADII.length;
      spark.position.set(Math.cos(angle) * COMPANION_AURA_SPARK_ORBIT, Math.sin(angle) * COMPANION_AURA_SPARK_ORBIT, 0.18);
      spark.renderOrder = 3;
      return spark;
    });
    this.companionAuraGlow.renderOrder = 1;
    this.companionAuraCore.renderOrder = 2;
    this.companionAura.add(this.companionAuraGlow, this.companionAuraCore, ...this.companionAuraSparks);
    this.companionAura.position.z = 0.12;
    this.companionAura.visible = false;
    this.greenTestMark = new THREE.Mesh(
      new THREE.OctahedronGeometry(0.11, 0),
      new THREE.MeshBasicMaterial({ color: 0x62d98b }),
    );
    this.greenTestMark.position.set(0.48, -0.38, 0.94);
    this.greenTestMark.visible = false;
    this.actionBubbles = ACTION_BUBBLE_COLORS.map((color, index) => {
      const bubble = new THREE.Mesh(
        new THREE.SphereGeometry(ACTION_BUBBLE_RADII[index]!, 16, 12),
        new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0, depthWrite: false }),
      );
      bubble.position.set(0.18, -0.08, 1.02);
      bubble.visible = false;
      return bubble;
    });
    this.group.add(
      this.body, this.eyeL, this.eyeR, this.mouth, this.hornL, this.hornR,
      this.companionAura, this.greenTestMark, ...this.actionBubbles,
    );
  }

  /** 状态与奖励外观 → 画面:更新表情参数，并只显示已解锁的参数化印记。 */
  render(state: PetState, appearance: PetAppearance = { rewardIds: [] }): void {
    this.expr = expressionFor(state);
    this.applyExpression();
    this.companionAura.visible = appearance.rewardIds.includes('companion-aura');
    // NOTE(2026-11-19 用户裁决):绿测印记只保留图鉴记录，不在团子本体显示；不得随解锁 ID 重新点亮。
    this.greenTestMark.visible = false;
  }

  /** 反应指令 → 动画:开心两跳 / 失败垂头闭眼 / 进食与复活跳一下 / 升级脉冲 / 进化形变 / 同行纪念鞠躬跳。 */
  play(reaction: Reaction): void {
    if (reaction === 'happy' || reaction === 'eat' || reaction === 'revive') {
      this.vy = 2.5;
      // NOTE: 单跳只有约半秒，构建成功容易错过；首跳落地后复用跳跃系统续一跳。
      if (reaction === 'happy') this.pendingHops = 1;
    }
    if (reaction === 'sad') this.sadT = SAD_SECONDS;
    if (reaction === 'levelup') this.morphT = Math.max(this.morphT, 0.5);
    if (reaction === 'evolve') {
      this.morphT = 1;
      this.vy = 3.5;
    }
    if (reaction === 'commemorate') {
      this.commemorateT = COMMEMORATE_SECONDS;
      this.vy = 2.2;
    }
    // 其余指令无对应动画,静默跳过(manifest 语义集允许缺省)
  }

  /**
   * 播放 REQ-018 动作库中的一项；新动作会打断尚未结束的上一项。
   * @param action 经 core 白名单校验的动作 ID
   * @returns 无返回值；动作只改本地渲染瞬态，不写宠物状态
   */
  playAction(action: PetActionId): void {
    // NOTE: 快速双击必须马上看到新动作；先清掉冲突计时器与旋转残值，再启动目标动作。
    this.spinT = 0;
    this.backflipT = 0;
    this.wiggleT = 0;
    this.sadT = 0;
    this.commemorateT = 0;
    this.sneezeT = 0;
    this.shyT = 0;
    this.actionBubbleT = 0;
    this.pendingHops = 0;
    this.vy = 0;
    this.group.position.y = 0;
    this.group.position.z = 0;
    this.group.rotation.x = 0;
    this.group.rotation.y = 0;
    for (const bubble of this.actionBubbles) {
      bubble.visible = false;
      (bubble.material as THREE.MeshBasicMaterial).opacity = 0;
    }

    switch (action) {
      case 'spin': this.playSpin(); break;
      case 'backflip': this.backflipT = BACKFLIP_SECONDS; break;
      case 'happy': this.play('happy'); break;
      case 'sad': this.play('sad'); break;
      case 'wiggle': this.wiggleT = WIGGLE_SECONDS; break;
      case 'bow': this.play('commemorate'); break;
      case 'dance':
        this.play('happy');
        this.playSpin();
        this.wiggleT = WIGGLE_SECONDS;
        break;
      case 'shy': this.playShy(); break;
      case 'sneeze': this.sneezeT = SNEEZE_SECONDS; break;
      case 'bubble':
        this.actionBubbleT = ACTION_BUBBLE_SECONDS;
        for (const bubble of this.actionBubbles) {
          bubble.position.set(0.18, -0.08, 1.02);
          bubble.scale.setScalar(0.55);
        }
        break;
    }
  }

  /**
   * 本体思考态(皮肤专属方法,PetSkin 接口不动):
   * on 时两只眼睛绕小圆轨道同相同速转圈(0.9s/圈,轨道半径 ≈4.5px,update 里按时间函数叠加到基准眼位);
   * off 恢复 expressionFor 正常眼位(基准坐标)。
   */
  setThinking(on: boolean): void {
    this.thinking = on;
    if (!on) {
      this.eyeL.position.set(-0.32, 0.15, 0.92);
      this.eyeR.position.set(0.32, 0.15, 0.92);
    }
  }

  /** 捏压(REQ-008,皮肤专属状态,不进 PetSkin 接口):按住捏扁,松手弹簧回弹 */
  setSqueezing(on: boolean): void {
    this.squeezing = on;
  }

  /** 捏晕了(REQ-008 彩蛋):原地左右晃 DIZZY_SECONDS 秒,衰减归 0 */
  playDizzy(): void {
    this.dizzyT = DIZZY_SECONDS;
  }

  // ── REQ-009 趣味动画(皮肤专属通道,不进 PetSkin 接口) ──

  /** 眼球跟随:设目标偏移(场景单位,调用方限幅);抑制态在 update 里归零回中 */
  setGaze(x: number, y: number): void {
    this.gazeTargetX = x;
    this.gazeTargetY = y;
  }

  /** 双击转圈:绕 Y 轴 360° 缓入缓出;已在转不叠加 */
  playSpin(): void {
    if (this.spinT <= 0) this.spinT = SPIN_SECONDS;
  }

  /** 悬停歪头:dir=1 向光标侧倾,-1 反向,0 回正 */
  setHoverTilt(dir: -1 | 0 | 1): void {
    this.tiltTarget = dir;
  }

  /** 害羞:从当前体色逐渐泛粉 + 小摇 SHY_SECONDS 秒 */
  playShy(): void {
    this.shyBaseColor.copy(this.colorCur);
    this.shyT = SHY_SECONDS;
  }

  /** 东张西望(闲置小动作):眼珠左右看一个来回 */
  playLook(): void {
    this.lookT = LOOK_SECONDS;
  }

  /** 小蹦两下(闲置小动作);跳/蹦进行中不叠加 */
  playHop(): void {
    if (this.vy === 0 && this.pendingHops === 0) {
      this.vy = HOP_VY;
      this.pendingHops = 1;
    }
  }

  /** 打瞌睡(深夜闲置):眼半闭 + 呼吸变缓加深 + 周期点头 */
  setSleepy(on: boolean): void {
    this.sleepyOn = on;
  }

  /** 每帧驱动:呼吸/果冻形变/眨眼/跳跃重力/形变脉冲/饿扁 lerp;由渲染循环调用 */
  update(dt: number): void {
    this.t += dt;
    if (this.sadT > 0) this.sadT = Math.max(0, this.sadT - dt);
    if (this.backflipT > 0) this.backflipT = Math.max(0, this.backflipT - dt);
    if (this.wiggleT > 0) this.wiggleT = Math.max(0, this.wiggleT - dt);
    if (this.sneezeT > 0) this.sneezeT = Math.max(0, this.sneezeT - dt);
    // 单正弦脉冲让垂头/压扁/闭眼同相起落，播完各通道自然归零，不留姿态残值。
    const sadPulse = this.sadT > 0 ? Math.sin((1 - this.sadT / SAD_SECONDS) * Math.PI) : 0;
    const sneezePulse = this.sneezeT > 0 ? Math.sin((1 - this.sneezeT / SNEEZE_SECONDS) * Math.PI) : 0;
    // 果冻形变:低模球 CPU 位移,开销可忽略
    const pos = this.body.geometry.attributes.position!;
    for (let i = 0; i < pos.count; i++) {
      const ox = this.basePositions[i * 3]!;
      const oy = this.basePositions[i * 3 + 1]!;
      const oz = this.basePositions[i * 3 + 2]!;
      const w = 1 + 0.04 * Math.sin(oy * 3 + this.t * 3);
      pos.setXYZ(i, ox * w, oy, oz * w);
    }
    pos.needsUpdate = true;
    // 饿扁 lerp(threejs 指南:value += (target-value)*alpha;天然可打断,不依赖动画回调)
    this.flatCur += (this.expr.flat - this.flatCur) * FLAT_LERP_ALPHA;
    // 捏压(REQ-008):捏住快速跟手;松手欠阻尼弹簧回 0——过冲为负 = 果冻拉高,回稳吸附防永抖
    if (this.squeezing) {
      this.squeezeVel = 0;
      this.squeezeCur += (1 - this.squeezeCur) * SQUEEZE_PRESS_ALPHA;
    } else if (this.squeezeCur !== 0 || this.squeezeVel !== 0) {
      const acc = -SQUEEZE_SPRING_K * this.squeezeCur - SQUEEZE_SPRING_C * this.squeezeVel;
      this.squeezeVel += acc * dt;
      this.squeezeCur += this.squeezeVel * dt;
      if (Math.abs(this.squeezeCur) < 0.002 && Math.abs(this.squeezeVel) < 0.02) {
        this.squeezeCur = 0;
        this.squeezeVel = 0;
      }
    }
    const squeezeY = 1 - (1 - SQUEEZE_SCALE_Y) * this.squeezeCur; // cur=1 → 压到 0.55;cur<0 → 拉高
    const squeezeXZ = 1 + (SQUEEZE_BULGE - 1) * this.squeezeCur; // cur=1 → 微鼓 1.04;cur<0 → 微缩
    // 形变脉冲:升级/进化时整体膨胀再回落(sin 两端为 0,天然过渡)
    if (this.morphT > 0) this.morphT = Math.max(0, this.morphT - dt);
    const pulse = 1 + 0.35 * Math.sin(this.morphT * Math.PI);
    // 呼吸:饿扁时振幅减半、频率减半——还活着,只是没力气;打瞌睡时变缓加深(REQ-009)
    const breatheAmp = this.sleepyOn ? SLEEPY_BREATHE_AMP : 0.03 - 0.015 * this.flatCur;
    const breatheFreq = this.sleepyOn ? SLEEPY_BREATHE_FREQ : BREATHE_FREQ * (1 - 0.5 * this.flatCur);
    const breathe = 1 + breatheAmp * Math.sin(this.t * breatheFreq);
    const s = this.expr.squash * this.expr.profile.size * breathe * pulse;
    // 挤压拉伸:垂直压到 FLAT_SCALE_Y,水平 FLAT_SPREAD(定稿 1.0=不摊开)
    const flatK = 1 - (1 - FLAT_SCALE_Y) * this.flatCur;
    const spreadK = 1 + (FLAT_SPREAD - 1) * this.flatCur;
    // 饼底贴住原落点:中心下沉量 = 被压掉的那半截,趴桌上不悬空
    const groundY = -(1 - flatK) * s;
    // 跳跃:重力抛物线,以 groundY 为地面(复活 = 饼弹起半空鼓成球)
    if (this.vy !== 0 || this.group.position.y > groundY) {
      this.group.position.y = Math.max(groundY, this.group.position.y + this.vy * dt);
      this.vy -= 9.8 * dt;
      if (this.group.position.y === groundY) {
        this.vy = 0;
        // REQ-009 小蹦两下:落地即续跳
        if (this.pendingHops > 0) {
          this.pendingHops--;
          this.vy = HOP_VY_NEXT;
        }
      }
    } else if (this.group.position.y < groundY) {
      // 地面抬升(复活 flat 归 0)时贴地回位——跳跃系统只管落地,不管地面涨上来
      this.group.position.y = groundY;
    }
    // REQ-009 眼球跟随:思考/被捏/晕眩/饿扁/打瞌睡时目标归零回中(它们的眼睛有自己的戏);
    // 东张西望(lookT)覆盖外部 gaze 目标
    const gazeSuppressed =
      this.thinking || this.squeezeCur > 0.3 || this.dizzyT > 0 || this.expr.flat > 0 || this.sleepyOn || sadPulse > 0;
    let gx = this.gazeTargetX;
    let gy = this.gazeTargetY;
    if (this.lookT > 0) {
      this.lookT = Math.max(0, this.lookT - dt);
      gx = Math.sin((1 - this.lookT / LOOK_SECONDS) * Math.PI * 2) * LOOK_AMPLITUDE;
      gy = 0;
    }
    if (gazeSuppressed) {
      gx = 0;
      gy = 0;
    }
    this.gazeX += (gx - this.gazeX) * 0.2;
    this.gazeY += (gy - this.gazeY) * 0.2;
    // 思考态:双眼绕小圆轨道同相同速转圈(eyeX=cos(t·2π/0.9)·r,eyeY=sin(·)·r,叠加基准眼位);
    // 呼吸/果冻抖动照旧,眨眼暂停(转圈时眨眼很奇怪);非思考态:基准位 + 眼球跟随
    if (this.thinking) {
      const a = (this.t * 2 * Math.PI) / THINK_ORBIT_PERIOD;
      const ox = Math.cos(a) * THINK_ORBIT_RADIUS;
      const oy = Math.sin(a) * THINK_ORBIT_RADIUS;
      this.eyeL.position.set(-0.32 + ox, 0.15 + oy, 0.92);
      this.eyeR.position.set(0.32 + ox, 0.15 + oy, 0.92);
    } else {
      this.eyeL.position.set(-0.32 + this.gazeX, 0.15 + this.gazeY, 0.92);
      this.eyeR.position.set(0.32 + this.gazeX, 0.15 + this.gazeY, 0.92);
    }
    // 眨眼:每 3~5 秒闭 0.12 秒;思考中/饿扁(眼已闭)/被捏(挤成 >_<)/打瞌睡(眼已半闭)暂停
    const squeezedShut = this.squeezeCur > 0.3;
    if (!this.thinking && !squeezedShut && !this.sleepyOn && this.expr.flat === 0 && this.t >= this.nextBlinkAt) {
      this.blinkUntil = this.t + 0.12;
      this.nextBlinkAt = this.t + 3 + Math.random() * 2;
    }
    // 闭眼下限 0.05:眯成一条线而不是消失(眨眼/饿扁/被捏同款闭眼视觉);打瞌睡半闭
    const eyeTarget = this.sleepyOn ? Math.min(this.expr.eyeOpen, SLEEPY_EYE_OPEN) : this.expr.eyeOpen;
    const reactionEyeTarget = sadPulse > 0 ? Math.min(eyeTarget, 1 - 0.92 * sadPulse) : eyeTarget;
    const eyeOpen = Math.max(0.05, !this.thinking && (squeezedShut || this.t < this.blinkUntil) ? 0.05 : reactionEyeTarget);
    this.eyeL.scale.y = eyeOpen;
    this.eyeR.scale.y = eyeOpen;
    // 撇嘴随垂头脉冲连续转动，不再跨过阈值瞬间翻面；结束帧自然恢复原表情。
    const baseMouthRotation = this.expr.mouthCurve >= 0 ? Math.PI : 0;
    this.mouth.rotation.z = baseMouthRotation * (1 - sadPulse);
    // 体色 lerp:饿扁变灰蓝与压扁同速,不跳色;害羞时泛粉(REQ-009)
    // 害羞按动作进度做 smootherstep 渐入：首帧几乎原色，随后一点一点变红；结束后柔和恢复体色。
    if (this.shyT > 0) {
      const progress = 1 - this.shyT / SHY_SECONDS;
      this.colorCur.copy(this.shyBaseColor).lerp(this.tmpColor.setHex(SHY_BLUSH), smootherstep(progress));
    } else {
      this.colorCur.lerp(this.tmpColor.setHex(this.expr.color), FLAT_LERP_ALPHA);
    }
    const mat = this.body.material as THREE.MeshStandardMaterial;
    mat.color.copy(this.colorCur);
    mat.emissive.copy(this.colorCur);
    // 失败时纵向最多轻压 18%、横向微鼓 6%；只缩小包络，不突破 80×80 视口。
    const sadScaleXZ = 1 + 0.06 * sadPulse;
    const sadScaleY = 1 - 0.18 * sadPulse;
    const sneezeScale = 1 - 0.08 * sneezePulse;
    this.group.scale.set(
      s * spreadK * squeezeXZ * sadScaleXZ * sneezeScale,
      s * flatK * squeezeY * sadScaleY * sneezeScale,
      s * spreadK * squeezeXZ * sadScaleXZ * sneezeScale,
    );
    // 打喷嚏短暂向镜头探头，结束后必须归 0，避免改变后续动作透视。
    this.group.position.z = SNEEZE_FORWARD * sneezePulse;
    // 捏压手感:捏实时轻微哆嗦(被捏的挣扎感);不捏归 0,防残留偏移
    this.group.position.x = this.squeezeCur > 0.02 ? Math.sin(this.t * 45) * 0.02 * this.squeezeCur : 0;
    // REQ-009 双击转圈:绕 Y 轴 360° 缓入缓出,播完归 0(半径不变,不破视口)
    if (this.spinT > 0) {
      this.spinT = Math.max(0, this.spinT - dt);
      const p = 1 - this.spinT / SPIN_SECONDS;
      const e = smootherstep(p);
      this.group.rotation.y = e * Math.PI * 2;
      if (this.spinT === 0) this.group.rotation.y = 0;
    }
    // REQ-015 纪念动作优先于瞌睡点头：单次正弦鞠躬，两端归 0，播完不留旋转残值。
    if (this.commemorateT > 0) {
      this.commemorateT = Math.max(0, this.commemorateT - dt);
      const p = 1 - this.commemorateT / COMMEMORATE_SECONDS;
      this.group.rotation.x = Math.sin(p * Math.PI) * COMMEMORATE_BOW_RAD;
      if (this.commemorateT === 0) this.group.rotation.x = 0;
    } else if (sadPulse > 0) {
      // 失败垂头优先于瞌睡点头；纪念动作仍是最高优先级，避免里程碑姿态被截断。
      this.group.rotation.x = sadPulse * SAD_BOW_RAD;
    } else if (this.backflipT > 0) {
      const p = 1 - this.backflipT / BACKFLIP_SECONDS;
      this.group.rotation.x = -smootherstep(p) * Math.PI * 2;
    } else if (sneezePulse > 0) {
      this.group.rotation.x = -0.28 * sneezePulse;
    } else if (this.sleepyOn) {
      // REQ-009 打瞌睡点头:每 4s 一次,1s 内起落;醒了归 0
      const phase = this.t % SLEEPY_NOD_PERIOD;
      this.group.rotation.x = phase < 1 ? Math.sin(phase * Math.PI) * SLEEPY_NOD_RAD : 0;
    } else if (this.group.rotation.x !== 0) {
      this.group.rotation.x = 0;
    }
    // REQ-009 歪头(悬停被盯)+ 害羞小摇 + 捏晕晃(REQ-008):rotation.z 三源叠加;
    // 捏/晕时歪头让位(tiltGoal 归零),害羞摇随时可叠加
    const tiltGoal = this.squeezeCur > 0.3 || this.dizzyT > 0 ? 0 : this.tiltTarget;
    this.tiltCur += (tiltGoal - this.tiltCur) * 0.08;
    let rz = this.tiltCur * HOVER_TILT_RAD;
    if (this.shyT > 0) {
      this.shyT = Math.max(0, this.shyT - dt);
      if (this.shyT < 1e-6) this.shyT = 0; // 清除 60fps 累减的浮点尾数，确保禁言与动作同期结束
      const p = 1 - this.shyT / SHY_SECONDS;
      // 使用动作自身进度与正弦包络：第一帧从 0 起摆，结束也归 0，不吃全局时间相位。
      rz += Math.sin(p * Math.PI * 4) * 0.06 * Math.sin(p * Math.PI);
    }
    if (this.dizzyT > 0) {
      this.dizzyT = Math.max(0, this.dizzyT - dt);
      rz += Math.sin(this.t * 12) * DIZZY_SWAY_RAD * (this.dizzyT / DIZZY_SECONDS);
    }
    if (this.wiggleT > 0) {
      const p = 1 - this.wiggleT / WIGGLE_SECONDS;
      rz += Math.sin(p * Math.PI * 4) * WIGGLE_RAD * (1 - p);
    }
    this.group.rotation.z = rz;

    // 同行光环只改透明度与星点轨道，不做整体缩放，避免呼吸时突破 80×80 视口。
    if (this.companionAura.visible) {
      const breathe = 0.5 + 0.5 * Math.sin(this.t * 1.4);
      this.companionAuraCore.material.opacity = 0.82 + 0.14 * breathe;
      this.companionAuraGlow.material.opacity = 0.3 + 0.16 * breathe;
      for (let i = 0; i < this.companionAuraSparks.length; i++) {
        const spark = this.companionAuraSparks[i]!;
        const offset = i * Math.PI * 2 / this.companionAuraSparks.length;
        const angle = offset + this.t * Math.PI * 2 / COMPANION_AURA_SPARK_PERIOD;
        spark.position.set(
          Math.cos(angle) * COMPANION_AURA_SPARK_ORBIT,
          Math.sin(angle) * COMPANION_AURA_SPARK_ORBIT,
          0.18,
        );
        spark.rotation.z = this.t * 0.7 + offset;
        // 各星点错相闪烁；最低透明度保留微光，不突然消失再闪现。
        spark.material.opacity = 0.68 + 0.27 * (0.5 + 0.5 * Math.sin(this.t * 2.4 + i * 2.1));
      }
    }

    if (this.actionBubbleT > 0) {
      this.actionBubbleT = Math.max(0, this.actionBubbleT - dt);
      const elapsed = ACTION_BUBBLE_SECONDS - this.actionBubbleT;
      for (let i = 0; i < this.actionBubbles.length; i++) {
        const bubble = this.actionBubbles[i]!;
        const local = (elapsed - i * ACTION_BUBBLE_STAGGER) / ACTION_BUBBLE_LIFE;
        const active = local >= 0 && local <= 1;
        bubble.visible = active;
        const material = bubble.material as THREE.MeshBasicMaterial;
        if (!active) {
          material.opacity = 0;
          continue;
        }
        // NOTE: 位移用 smootherstep，透明度前后各留柔和缓冲；五颗泡泡错峰而非同时闪现。
        const move = smootherstep(local);
        const sway = Math.sin(local * Math.PI * 2) * 0.025;
        bubble.position.set(0.18 + ACTION_BUBBLE_DRIFT[i]! * move + sway, -0.08 + 0.78 * move, 1.02);
        bubble.scale.setScalar(0.55 + 0.55 * move);
        const fadeIn = smootherstep(local / 0.12);
        const fadeOut = 1 - smootherstep((local - 0.68) / 0.32);
        material.opacity = 0.72 * fadeIn * fadeOut;
      }
    }
  }

  private applyExpression(): void {
    const mat = this.body.material as THREE.MeshStandardMaterial;
    // 体色由 update 的 colorCur lerp 接管,这里只定发光强度与离散文案(嘴朝向/五官可见性)
    mat.emissiveIntensity = this.expr.profile.emissive;
    this.mouth.rotation.z = this.expr.mouthCurve >= 0 ? Math.PI : 0;
    this.mouth.visible = this.expr.profile.hasMouth;
    this.hornL.visible = this.hornR.visible = this.expr.profile.hasHorns;
  }
}
