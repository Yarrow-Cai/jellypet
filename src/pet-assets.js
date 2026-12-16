const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');

const REQUIRED_FILES = ['pet.json', 'pet.js', 'index.html'];

const PATCH_RULES = [
  {
    id: 'happyEyes',
    label: '弯月眯眯眼 (happy)',
    critical: false,
    anchor: 'return l.map(([u,f])=>[u*h,f*d])}return Zc(10,8.5,10,10*n/s)}',
    alreadyMarker: 'if(i==="happy"){let r=[];',
    apply(code) {
      const happyShape = 'if(i==="happy"){let r=[];for(let o=0;o<=24;o++){let a=Math.PI*.15+Math.PI*.7*(o/24);r.push([Math.cos(a)*14,-Math.sin(a)*10+3])}for(let o=24;o>=0;o--){let a=Math.PI*.15+Math.PI*.7*(o/24);r.push([Math.cos(a)*9.5,-Math.sin(a)*5.5+3])}return Ya(r,[0,-3],.2)}';
      return code.replace(this.anchor, 'return l.map(([u,f])=>[u*h,f*d])}' + happyShape + 'return Zc(10,8.5,10,10*n/s)}');
    }
  },
  {
    id: 'dizzyEyes',
    label: '旋转蚊香眼 (dizzy)',
    critical: false,
    anchor: 'v.globalAlpha=1,v.fillStyle="#fff";for(let de of Pe)Jc(v,de.map(([he,ve])=>[he*te+me*Z,ve*te+ye*Z])),v.fill();',
    alreadyMarker: 'if(_==="dizzy"){const ph=performance.now()*.011;',
    apply(code) {
      const spiralDraw =
        'v.globalAlpha=1;' +
        'if(_==="dizzy"){' +
          'const ph=performance.now()*.011;' +
          'v.strokeStyle="#fff";v.lineWidth=3.6;v.lineCap="round";v.lineJoin="round";' +
          'for(let idx=0;idx<Pe.length;idx++){' +
            'const pts=Pe[idx];' +
            'let cx0=0,cy0=0;for(let q of pts){cx0+=q[0];cy0+=q[1];}' +
            'cx0=cx0/pts.length*te+me*Z;cy0=cy0/pts.length*te+ye*Z;' +
            'const dir=idx===0?1:-1;' +
            'v.beginPath();' +
            'for(let s=0;s<=64;s++){' +
              'const t=s/64,ang=dir*(t*Math.PI*5.2-ph),rad=1.2+t*14.5*te;' +
              'const sx=cx0+Math.cos(ang)*rad,sy=cy0+Math.sin(ang)*rad;' +
              's===0?v.moveTo(sx,sy):v.lineTo(sx,sy);' +
            '}' +
            'v.stroke();' +
          '}' +
        '}else{' +
          'v.fillStyle="#fff";for(let de of Pe)Jc(v,de.map(([he,ve])=>[he*te+me*Z,ve*te+ye*Z])),v.fill();' +
        '}';
      return code.replace(this.anchor, spiralDraw);
    }
  },
  {
    id: 'dizzyCache',
    label: '头晕帧动画缓存刷新',
    critical: false,
    anchor: 'let b=`${ke}:${w}:${W.toFixed(3)}:${J.toFixed(2)}:${O.toFixed(2)}:${V.toFixed(3)}:${_e.toFixed(3)}:${z.toFixed(3)}:${Xe.toFixed(3)}:${K.toFixed(3)}:${oe.map(L=>`${L.phase.toFixed(3)},${L.opacity.toFixed(3)}`).join(";")}`;',
    alreadyMarker: 'ke==="dizzy"?Math.floor(performance.now()/24):0',
    apply(code) {
      const cachePatched = 'let b=`${ke}:${ke==="dizzy"?Math.floor(performance.now()/24):0}:${w}:${W.toFixed(3)}:${J.toFixed(2)}:${O.toFixed(2)}:${V.toFixed(3)}:${_e.toFixed(3)}:${z.toFixed(3)}:${Xe.toFixed(3)}:${K.toFixed(3)}:${oe.map(L=>`${L.phase.toFixed(3)},${L.opacity.toFixed(3)}`).join(";")}`;';
      return code.replace(this.anchor, cachePatched);
    }
  },
  {
    id: 'paletteAndCrawlApi',
    label: '动态换肤与蠕动接口',
    critical: false,
    anchor: 'return{expr:d,angry:u,pleading:f,boot:g,shutdown:v,wobble:m,setState:De,getState:()=>me,setEdgeStick:Je,playBounce:ve,update:I,getMorphEyeOpacity:()=>P,getMorphBlink:()=>F,getHeadTiltZ:()=>he,getWobbleZ:()=>p,dispose:Xe}',
    alreadyMarker: 'setPalette(pal){const p=pal||',
    apply(code) {
      const withPalette = 'return{expr:d,angry:u,pleading:f,boot:g,shutdown:v,wobble:m,setState:De,getState:()=>me,setPalette(pal){const p=pal||{center:In,edge:Dn,glow:xn};for(const k of Object.keys(zd)){zd[k].centerColor=p.center;zd[k].edgeColor=p.edge;zd[k].glowColor=p.glow}Ue.set(p.center);ne.set(p.edge);te.set(p.glow)},setCrawlMotion(cm){const v=cm||{rock:0,spread:0,squash:0,wobble:0};c.uniforms._jpRock=v.rock||0;c.uniforms.slimeSpread.value=Pt.morph.spreadFactor+(v.spread||0);c.uniforms.slimeSquash.value=Pt.morph.squashFactor+(v.squash||0);c.uniforms.slimeWobbleAmp.value=Pt.morph.wobbleAmp+(v.wobble||0)},setEdgeStick:Je,playBounce:ve,update:I,getMorphEyeOpacity:()=>P,getMorphBlink:()=>F,getHeadTiltZ:()=>he,getWobbleZ:()=>p,dispose:Xe}';
      return code.replace(this.anchor, withPalette);
    }
  },
  {
    id: 'dockRockUniform',
    label: '爬行剪切 uniform',
    critical: false,
    anchor: 'c.uniforms.dockRock.value=0,',
    alreadyMarker: 'c.uniforms.dockRock.value=c.uniforms._jpRock||0,',
    apply(code) {
      return code.replace(this.anchor, 'c.uniforms.dockRock.value=c.uniforms._jpRock||0,');
    }
  },
  {
    id: 'eyeUniforms',
    label: '眼睛平面 uniform 同步',
    critical: false,
    anchor: 'for(let me of["slimeBlend","slimeAxis","slimeSquash","slimeBodyShift","slimeAnchorR","slimeBand"])ee.uniforms[me]=o[me];',
    alreadyMarker: '["slimeBlend","slimeAxis","slimeSquash","slimeBodyShift","slimeAnchorR","slimeBand","dockRock"]',
    apply(code) {
      return code.replace(this.anchor, 'for(let me of["slimeBlend","slimeAxis","slimeSquash","slimeBodyShift","slimeAnchorR","slimeBand","dockRock"])ee.uniforms[me]=o[me];');
    }
  },
  {
    id: 'eyeShaderDecl',
    label: '眼睛着色器 dockRock 声明',
    critical: false,
    anchor: 'uniform vec2 slimeBand;\n    `)',
    alreadyMarker: 'uniform vec2 slimeBand;\n      uniform float dockRock;',
    apply(code) {
      return code.replace(this.anchor, 'uniform vec2 slimeBand;\n      uniform float dockRock;\n    `)');
    }
  },
  {
    id: 'eyeShaderShift',
    label: '眼睛平面剪切跟随',
    critical: false,
    anchor: 'faceWorld.xy += slimeAxis * (slimeAnchorR * centerWeight * slimeSquash + slimeBodyShift * slimeBlend);',
    alreadyMarker: 'float faceD = dot(faceWorld.xy - modelMatrix[3].xy, slimeAxis);',
    apply(code) {
      return code.replace(
        this.anchor,
        this.anchor + '\n        float faceD = dot(faceWorld.xy - modelMatrix[3].xy, slimeAxis);\n        faceWorld.xy += vec2(-slimeAxis.y, slimeAxis.x) * dockRock * max(0.0, slimeAnchorR - faceD) * slimeBlend;'
      );
    }
  },
  {
    id: 'handleMethods',
    label: 'threePetHandle 扩展方法',
    critical: false,
    anchor: 'debugSlimeOverride(B){Y||(_e=B,n.noteActivity())}',
    alreadyMarker: ',setPalette(B){Y||t||(r.setPalette(B)',
    apply(code) {
      return code.replace(this.anchor, this.anchor + ',setPalette(B){Y||t||(r.setPalette(B),n.noteActivity())},setCrawlMotion(B){Y||t||(r.setCrawlMotion(B),n.noteActivity())}');
    }
  },
  {
    id: 'shyDuration',
    label: '抚摸害羞 1.2s 触发',
    critical: false,
    anchor: 'this.pettingMs>=3e3&&!this.shyFired',
    alreadyMarker: 'this.pettingMs>=1200&&!this.shyFired',
    apply(code) {
      return code.replace(this.anchor, 'this.pettingMs>=1200&&!this.shyFired');
    }
  },
  // ---- 多 Agent 混色流动：uniform 必须在材质创建时就声明，编译后再加不会上传 ----
  {
    id: 'mixUniforms',
    label: '多 Agent 混色 uniform',
    critical: false,
    anchor: 'dockRock:{value:0},petOpacity:{value:1},',
    alreadyMarker: 'jpMixCount:{value:0},jpMixAmount:{value:0},',
    apply(code) {
      const trio = '{value:[new We,new We,new We,new We]}';
      return code.replace(
        this.anchor,
        `dockRock:{value:0},jpMixCount:{value:0},jpMixAmount:{value:0},jpMixCenter:${trio},jpMixEdge:${trio},jpMixGlow:${trio},petOpacity:{value:1},`
      );
    }
  },
  {
    id: 'mixShaderDecl',
    label: '混色着色器声明',
    critical: false,
    anchor: 'uniform float shutdownSweepX;\n      varying vec3 vNormal;',
    alreadyMarker: 'uniform vec3 jpMixCenter[4];',
    apply(code) {
      return code.replace(
        this.anchor,
        'uniform float shutdownSweepX;\n' +
        '      uniform float time;\n' +
        '      uniform float jpMixCount;\n' +
        '      uniform float jpMixAmount;\n' +
        '      uniform vec3 jpMixCenter[4];\n' +
        '      uniform vec3 jpMixEdge[4];\n' +
        '      uniform vec3 jpMixGlow[4];\n' +
        '      varying vec3 vNormal;'
      );
    }
  },
  {
    id: 'mixShaderFlow',
    label: '混色流动着色',
    critical: false,
    anchor: 'vec3 baseColor = mix(centerColor, edgeColor, colorFalloff);\n        vec3 glow = glowColor * pow(fresnel, 1.5) * 1.3;',
    alreadyMarker: 'vec3 baseColor = mix(jpC, jpE, colorFalloff);',
    apply(code) {
      // 物体空间坐标随球体自转，再叠一层随时间的涡旋，N 种颜色沿环形带高斯过渡
      const glsl = [
        'vec3 jpC = centerColor;',
        'vec3 jpE = edgeColor;',
        'vec3 jpG = glowColor;',
        'if (jpMixAmount > 0.001 && jpMixCount > 1.5) {',
        '  vec3 jq = normalize(vLocalPos);',
        '  float jt = time * 0.42;',
        '  float jsw = atan(jq.z, jq.x) + 1.25 * sin(jq.y * 2.6 + jt) + 0.55 * sin((jq.x - jq.z) * 3.4 - jt * 1.3);',
        '  float ju = fract(jsw * 0.15915494 + jt * 0.06);',
        '  vec3 mC = vec3(0.0); vec3 mE = vec3(0.0); vec3 mG = vec3(0.0); float jws = 0.0;',
        '  for (int k = 0; k < 4; k++) {',
        '    if (float(k) >= jpMixCount) break;',
        '    float jc = (float(k) + 0.5) / jpMixCount;',
        '    float jd = abs(ju - jc); jd = min(jd, 1.0 - jd);',
        '    float jw = exp(-pow(jd * jpMixCount * 2.2, 2.0));',
        '    mC += jpMixCenter[k] * jw; mE += jpMixEdge[k] * jw; mG += jpMixGlow[k] * jw; jws += jw;',
        '  }',
        '  jws = max(jws, 0.0001);',
        '  jpC = mix(centerColor, mC / jws, jpMixAmount);',
        '  jpE = mix(edgeColor, mE / jws, jpMixAmount);',
        '  jpG = mix(glowColor, mG / jws, jpMixAmount);',
        '}',
        'vec3 baseColor = mix(jpC, jpE, colorFalloff);',
        'vec3 glow = jpG * pow(fresnel, 1.5) * 1.3;'
      ].join('\n        ');
      return code.replace(this.anchor, glsl);
    }
  },
  {
    id: 'mixAmountTick',
    label: '混色淡入淡出（生气时让位红色）',
    critical: false,
    anchor: 'let j=Q.blend>.5&&d.getIdleTimer()',
    alreadyMarker: 'const jpTg=(U._jpMixTarget||0)*(1-L);',
    apply(code) {
      return code.replace(
        this.anchor,
        '{const U=c.uniforms;if(U.jpMixAmount){const jpTg=(U._jpMixTarget||0)*(1-L);U.jpMixAmount.value+=(jpTg-U.jpMixAmount.value)*Math.min(1,2.5*b);Math.abs(jpTg-U.jpMixAmount.value)<.002&&(U.jpMixAmount.value=jpTg)}}' + this.anchor
      );
    }
  },
  // ---- 宿主驱动的身体形变（墩墩 / 钟摆等新动作）----
  {
    id: 'bodyFxTick',
    label: '宿主身体形变（墩墩）',
    critical: false,
    anchor: 'a.position.y+=bt*(Math.cos(p)-1)}let Zt=i.eyePair.position.clone();',
    alreadyMarker: 'const jb=c.uniforms._jpBody;',
    apply(code) {
      return code.replace(
        this.anchor,
        'a.position.y+=bt*(Math.cos(p)-1)}{const jb=c.uniforms._jpBody;if(jb){a.scale.x*=jb.sx;a.scale.y*=jb.sy;a.scale.z*=jb.sz;a.position.x+=jb.dx;a.position.y+=jb.dy;a.rotation.z+=jb.rz}}let Zt=i.eyePair.position.clone();'
      );
    }
  },
  {
    id: 'jellyFxApi',
    label: '混色 / 形变 / 哭唧唧接口',
    critical: false,
    anchor: 'getState:()=>me,',
    alreadyMarker: 'setPaletteMix(list){const U=c.uniforms;',
    apply(code) {
      const api =
        'setPaletteMix(list){const U=c.uniforms;if(!U.jpMixCenter)return;const arr=Array.isArray(list)?list.slice(0,4):[];' +
          'arr.forEach((p,k)=>{U.jpMixCenter.value[k].set(p.center);U.jpMixEdge.value[k].set(p.edge);U.jpMixGlow.value[k].set(p.glow)});' +
          'arr.length>=2?(U.jpMixCount.value=arr.length,U._jpMixTarget=1):(U._jpMixTarget=0)},' +
        'setBodyFx(fx){c.uniforms._jpBody=fx?{sx:+fx.sx||1,sy:+fx.sy||1,sz:+fx.sz||+fx.sx||1,dx:+fx.dx||0,dy:+fx.dy||0,rz:+fx.rz||0}:null},' +
        'plead(sec){f.trigger(sec>0?sec:2.5)},';
      return code.replace(this.anchor, this.anchor + api);
    }
  },
  {
    id: 'jellyFxHandle',
    label: 'threePetHandle 新动作方法',
    critical: false,
    anchor: 'debugSlimeOverride(B){Y||(_e=B,n.noteActivity())}',
    alreadyMarker: ',setPaletteMix(B){Y||t||(r.setPaletteMix(B)',
    apply(code) {
      return code.replace(
        this.anchor,
        this.anchor +
          ',setPaletteMix(B){Y||t||(r.setPaletteMix(B),n.noteActivity())}' +
          ',setBodyFx(B){Y||t||(r.setBodyFx(B),n.noteActivity())}' +
          ',plead(B){Y||t||(r.plead(B),n.noteActivity())}'
      );
    }
  }
];

function patchPetJsWithReport(buf) {
  const rawBuf = Buffer.isBuffer(buf) ? buf : Buffer.from(String(buf || ''), 'utf8');
  const sha256 = crypto.createHash('sha256').update(rawBuf).digest('hex');
  let code = rawBuf.toString('utf8');
  const applied = [];
  const missed = [];

  for (const rule of PATCH_RULES) {
    if (rule.alreadyMarker && code.includes(rule.alreadyMarker)) {
      applied.push({ id: rule.id, label: rule.label, mode: 'already-patched' });
    } else if (code.includes(rule.anchor)) {
      code = rule.apply(code);
      applied.push({ id: rule.id, label: rule.label, mode: 'patched' });
    } else {
      missed.push({ id: rule.id, label: rule.label });
    }
  }

  let compatibility = 'full';
  if (missed.length === PATCH_RULES.length) {
    compatibility = code.includes('DaimonPetThree') ? 'minimal' : 'incompatible';
  } else if (missed.length > 0) {
    compatibility = 'partial';
  }

  return {
    buffer: Buffer.from(code, 'utf8'),
    sha256,
    applied,
    missed,
    totalCount: PATCH_RULES.length,
    appliedCount: applied.length,
    compatibility
  };
}

function patchPetJs(buf) {
  return patchPetJsWithReport(buf).buffer;
}

const MOUNT_RE = /(threePetHandle\s*=\s*threeApi\.mount\([^;\n]*\);)/;
const SHIM_TAG = '<script src="../src/widget-shim.js"></script>';

function inspectIndexHtml(htmlText) {
  const html = String(htmlText || '');
  const shimPresent = /widget-shim\.js/i.test(html);
  const handlePresent = /window\.__jpHandle\s*=/.test(html);
  const hasHeadClose = /<\/head>/i.test(html);
  const hasMountAnchor = MOUNT_RE.test(html);
  const hasThreeApi = html.includes('DaimonPetThree') || hasMountAnchor;
  return {
    shimPresent,
    handlePresent,
    hasHeadClose,
    hasMountAnchor,
    hasThreeApi,
    autoPatchable: (shimPresent || hasHeadClose) && (handlePresent || hasMountAnchor)
  };
}

function injectIndexHtml(htmlText) {
  let html = String(htmlText || '');
  let shimInjected = false;
  let handleInjected = false;

  if (!/widget-shim\.js/i.test(html) && /<\/head>/i.test(html)) {
    html = html.replace(/<\/head>/i, `  ${SHIM_TAG}\n</head>`);
    shimInjected = true;
  }

  if (!/window\.__jpHandle\s*=/.test(html) && MOUNT_RE.test(html)) {
    html = html.replace(MOUNT_RE, '$1\n          window.__jpHandle = threePetHandle;');
    handleInjected = true;
  }

  const info = inspectIndexHtml(html);
  return {
    html,
    shimInjected,
    handleInjected,
    ...info
  };
}

function validatePetManifest(jsonText) {
  try {
    const manifest = JSON.parse(String(jsonText || ''));
    if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) {
      return { ok: false, manifest: null, error: 'pet.json 不是合法对象' };
    }
    if (manifest.renderer && manifest.renderer !== 'three') {
      return { ok: false, manifest, error: `pet.json renderer 为 "${manifest.renderer}"，预期为 "three"` };
    }
    return { ok: true, manifest, error: null };
  } catch (err) {
    return { ok: false, manifest: null, error: 'pet.json JSON 解析失败: ' + err.message };
  }
}

function hasAllRequiredFiles(dir) {
  if (!dir || !fs.existsSync(dir)) return false;
  return REQUIRED_FILES.every((name) => {
    try {
      return fs.statSync(path.join(dir, name)).isFile();
    } catch {
      return false;
    }
  });
}

function resolvePetDirectory({ userDataPetDir, repoPetDir, envPetDir } = {}) {
  if (envPetDir) {
    return { dir: envPetDir, sourceType: 'env' };
  }
  if (userDataPetDir && hasAllRequiredFiles(userDataPetDir)) {
    return { dir: userDataPetDir, sourceType: 'userData' };
  }
  if (repoPetDir && hasAllRequiredFiles(repoPetDir)) {
    return { dir: repoPetDir, sourceType: 'repo' };
  }
  return { dir: userDataPetDir || repoPetDir || '', sourceType: 'none' };
}

function inspectPetDirectory(dir, sourceType = 'unknown') {
  const issues = [];
  const files = {};
  let existsDir = false;
  try {
    existsDir = Boolean(dir && fs.existsSync(dir) && fs.statSync(dir).isDirectory());
  } catch {}

  for (const name of REQUIRED_FILES) {
    const full = dir ? path.join(dir, name) : '';
    let stat = null;
    try {
      if (full && fs.existsSync(full)) stat = fs.statSync(full);
    } catch {}
    files[name] = {
      exists: Boolean(stat && stat.isFile()),
      size: stat && stat.isFile() ? stat.size : 0,
      path: full
    };
    if (!files[name].exists) {
      issues.push(`缺少必需文件 ${name}`);
    } else if (files[name].size === 0) {
      issues.push(`文件 ${name} 为空`);
    }
  }

  let manifestCheck = { ok: false, manifest: null, error: null };
  if (files['pet.json'].exists) {
    manifestCheck = validatePetManifest(fs.readFileSync(files['pet.json'].path, 'utf8'));
    if (!manifestCheck.ok) issues.push(manifestCheck.error);
  }

  let htmlInfo = null;
  if (files['index.html'].exists) {
    htmlInfo = inspectIndexHtml(fs.readFileSync(files['index.html'].path, 'utf8'));
    if (!htmlInfo.hasThreeApi) {
      issues.push('index.html 未包含 Three.js 桌宠挂载逻辑（DaimonPetThree）');
    } else if (!htmlInfo.shimPresent || !htmlInfo.handlePresent) {
      if (htmlInfo.autoPatchable) {
        issues.push('index.html 尚未注入宿主垫片（服务启动时会自动动态补齐，也可点击修复）');
      } else {
        issues.push('index.html 缺少宿主接入点且无法自动定位注入位置');
      }
    }
  }

  let patchReport = null;
  if (files['pet.js'].exists) {
    const raw = fs.readFileSync(files['pet.js'].path);
    const res = patchPetJsWithReport(raw);
    patchReport = {
      sha256: res.sha256,
      shortHash: res.sha256.slice(0, 12),
      appliedCount: res.appliedCount,
      totalCount: res.totalCount,
      missed: res.missed,
      compatibility: res.compatibility
    };
    if (res.compatibility === 'incompatible') {
      issues.push('pet.js 未检测到 DaimonPetThree 运行时，可能版本不兼容或文件错误');
    } else if (res.compatibility === 'minimal') {
      issues.push(`pet.js 可运行基础渲染，但全部 ${res.totalCount} 项增强补丁未命中（可能原版已更新）`);
    } else if (res.compatibility === 'partial') {
      issues.push(`pet.js 部分增强补丁未命中（${res.appliedCount}/${res.totalCount} 命中：${res.missed.map((m) => m.label).join('、')}）`);
    }
  }

  const missingAny = REQUIRED_FILES.some((n) => !files[n].exists || files[n].size === 0);
  let status = 'ready';
  if (missingAny) {
    status = 'missing';
  } else if (!manifestCheck.ok || (patchReport && patchReport.compatibility === 'incompatible') || (htmlInfo && !htmlInfo.hasThreeApi)) {
    status = 'invalid';
  } else if ((patchReport && patchReport.compatibility !== 'full') || (htmlInfo && !htmlInfo.autoPatchable)) {
    status = 'degraded';
  }

  return {
    status,
    ready: status === 'ready' || status === 'degraded',
    dir,
    existsDir,
    sourceType,
    files,
    manifest: manifestCheck.manifest,
    html: htmlInfo,
    patch: patchReport,
    issues
  };
}

function importPetAssets(sourceDir, targetDir) {
  if (!sourceDir || !fs.existsSync(sourceDir)) {
    throw new Error('源目录不存在: ' + sourceDir);
  }
  for (const name of REQUIRED_FILES) {
    const p = path.join(sourceDir, name);
    if (!fs.existsSync(p) || !fs.statSync(p).isFile()) {
      throw new Error(`源目录缺少 ${name}`);
    }
  }

  const manifestRaw = fs.readFileSync(path.join(sourceDir, 'pet.json'), 'utf8');
  const manifestCheck = validatePetManifest(manifestRaw);
  if (!manifestCheck.ok) {
    throw new Error(manifestCheck.error);
  }

  const petJsBuf = fs.readFileSync(path.join(sourceDir, 'pet.js'));
  if (!petJsBuf.length) {
    throw new Error('pet.js 为空文件');
  }
  const patchCheck = patchPetJsWithReport(petJsBuf);
  if (patchCheck.compatibility === 'incompatible') {
    throw new Error('pet.js 未检测到 Kimi Three.js 桌宠运行时（DaimonPetThree）');
  }

  const rawHtml = fs.readFileSync(path.join(sourceDir, 'index.html'), 'utf8');
  const injected = injectIndexHtml(rawHtml);
  if (!injected.hasThreeApi) {
    throw new Error('index.html 未检测到桌宠挂载代码（DaimonPetThree）');
  }

  fs.mkdirSync(targetDir, { recursive: true });

  const writeAtomic = (filePath, data) => {
    const tmp = filePath + '.jellypet.tmp';
    fs.writeFileSync(tmp, data);
    fs.renameSync(tmp, filePath);
  };

  writeAtomic(path.join(targetDir, 'pet.json'), manifestRaw);
  writeAtomic(path.join(targetDir, 'pet.js'), petJsBuf);
  writeAtomic(path.join(targetDir, 'index.html'), Buffer.from(injected.html, 'utf8'));

  return inspectPetDirectory(targetDir, 'userData');
}

function getDefaultDiscoveryRoots(homeDir = os.homedir()) {
  const roots = [
    path.join(homeDir, '.kimi-work'),
    path.join(homeDir, '.daimon'),
    path.join(homeDir, '.config', 'kimi-work'),
    path.join(homeDir, 'Library', 'Application Support', 'Kimi Work'),
    path.join(homeDir, 'Library', 'Application Support', 'kimi-work'),
    path.join(homeDir, 'Library', 'Application Support', 'Kimi'),
    path.join(homeDir, 'Library', 'Application Support', 'Daimon'),
    path.join(homeDir, 'Library', 'Application Support', 'daimon')
  ];

  // Also check any *kimi* or *daimon* folders directly under ~/Library/Application Support
  const appSupport = path.join(homeDir, 'Library', 'Application Support');
  try {
    if (fs.existsSync(appSupport)) {
      for (const entry of fs.readdirSync(appSupport, { withFileTypes: true })) {
        if (entry.isDirectory() && /(kimi|daimon)/i.test(entry.name)) {
          roots.push(path.join(appSupport, entry.name));
        }
      }
    }
  } catch {}

  return [...new Set(roots)];
}

const SKIP_DIRS = new Set([
  'node_modules',
  '.git',
  'Cache',
  'GPUCache',
  'Code Cache',
  'DawnGraphiteCache',
  'DawnWebGPUCache',
  'Crashpad',
  'Logs',
  'Blob_storage',
  'Session Storage',
  'Local Storage'
]);

function discoverKimiWorkAssets({ homeDir = os.homedir(), extraRoots = [], maxDepth = 10 } = {}) {
  const roots = [...new Set([...extraRoots, ...getDefaultDiscoveryRoots(homeDir)])];
  const seenDirs = new Set();
  const candidates = [];

  function walk(dir, depth) {
    if (depth > maxDepth) return;
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }

    const hasPetJson = entries.some((e) => e.isFile() && e.name === 'pet.json');
    if (hasPetJson && !seenDirs.has(dir)) {
      seenDirs.add(dir);
      const report = inspectPetDirectory(dir, 'discovered');
      if (report.files['pet.js'].exists && report.files['index.html'].exists) {
        let mtimeMs = 0;
        try {
          mtimeMs = fs.statSync(path.join(dir, 'pet.js')).mtimeMs;
        } catch {}
        const parts = dir.split(path.sep);
        const wIdx = parts.lastIndexOf('widgets');
        const widgetId = wIdx >= 0 && parts[wIdx + 1] ? parts[wIdx + 1] : path.basename(path.dirname(dir));
        candidates.push({
          dir,
          widgetId,
          mtimeMs,
          status: report.status,
          compatibility: report.patch?.compatibility || 'unknown',
          shortHash: report.patch?.shortHash || '',
          manifest: report.manifest
        });
      }
    }

    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      if (SKIP_DIRS.has(entry.name)) continue;
      walk(path.join(dir, entry.name), depth + 1);
    }
  }

  for (const root of roots) {
    if (root && fs.existsSync(root)) {
      walk(root, 0);
    }
  }

  candidates.sort((a, b) => {
    const score = (c) => (c.status === 'ready' ? 2 : c.status === 'degraded' ? 1 : 0);
    return score(b) - score(a) || b.mtimeMs - a.mtimeMs;
  });

  return candidates;
}

module.exports = {
  REQUIRED_FILES,
  PATCH_RULES,
  patchPetJs,
  patchPetJsWithReport,
  inspectIndexHtml,
  injectIndexHtml,
  validatePetManifest,
  hasAllRequiredFiles,
  resolvePetDirectory,
  inspectPetDirectory,
  importPetAssets,
  discoverKimiWorkAssets
};
