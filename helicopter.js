
"use strict";

// --- 설정 상수 ---
const STATE = { HOVERING: 0, LANDING: 1, LANDED: 2, TAKEOFF: 3 };
// 2D 렌더링: 카메라 위치는 사용하지 않지만 조명 계산을 위해 유지
const EYE_POS = [0, 0, 1.0]; // 2D 렌더링용 (Z는 사용하지 않음)

// --- 전역 변수 ---
let gl, canvas;
let program;
let bufferInfo = {}; // 버퍼 정보 저장
let uniforms = {};   // 유니폼 위치 저장
let lightUniforms = [];

let state = {
    heliMode: STATE.HOVERING,
    heliPos: { x: -10.0, y: 2.5, z: 0.0 }, // 초기: 왼쪽 화면 밖에 숨김
    heliTarget: { x: -2.5, y: 2.5, z: 0.0 }, // 목표: 왼쪽 위 모서리 근처
    rotorAngle: 0,
    shipY: -0.8,
    time: 0,
    flares: [],
    heliVisible: false, // 헬리콥터가 화면에 보이는지 여부
    debugMode: 0, // 디버그 모드: 0=정상, 1=전역ambient만, 2=조명별, 3=밝기값, 4=단계별
    flareExploded: false // 조명탄이 터졌는지 여부
};

const MAX_LIGHTS = 10;
let lights = [];

// 조명 활성화 상태
let lightStates = {
    helicopter: true,       // 헬기 하단 조명
    ship1: true,            // 함선 조명 1 (왼쪽 선미)
    ship4: true,            // 함선 조명 4 (함교 오른쪽)
    verticalLight: true,    // 위에서 바다로 수직 조명
    flares: true            // 조명탄 조명
};

// --- 지오메트리 데이터 생성 ---
function createGeometry() {
    // 1. 사각형 (함선, 헬기 부품용) - 법선은 Z축(정면) 향함
    const rectPositions = [
        -0.5, -0.5, 0,  0.5, -0.5, 0,  -0.5, 0.5, 0,
        -0.5, 0.5, 0,   0.5, -0.5, 0,   0.5, 0.5, 0
    ];
    const rectNormals = [
        0,0,1, 0,0,1, 0,0,1,
        0,0,1, 0,0,1, 0,0,1
    ];

    // 직각 삼각형: 위쪽(0.5, -0.5 ↔ 0.5, 0.5)와 왼쪽(-0.5, -0.5 ↔ -0.5, 0.5)가 평면
    const trianglePositions = [
        -0.5, -0.5, 0,   0.5, -0.5, 0,   -0.5, 0.5, 0
    ];
    const triangleNormals = [
        0,0,1,   0,0,1,   0,0,1
    ];
    // 직각 삼각형 기본: 위쪽(0.5, -0.5 ↔ 0.5, 0.5)와 왼쪽(-0.5, -0.5 ↔ -0.5, 0.5)가 평면
    const triangleBasePositions = [
        -0.5, -0.5, 0,   0.5, -0.5, 0,   -0.5, 0.5, 0
    ];
    const triangleBaseNormals = [
        0,0,1,   0,0,1,   0,0,1
    ];

    // 180도 회전된 삼각형 (정점을 미리 회전)
    const triangle180Positions = [];
    const triangle180Normals = [];
    for(let i = 0; i < triangleBasePositions.length; i += 3) {
        // 180도 회전: (x, y) -> (-x, -y)
        triangle180Positions.push(
            -triangleBasePositions[i],     // -x
            -triangleBasePositions[i+1],   // -y
            triangleBasePositions[i+2]     // z (그대로)
        );
        // 법선은 항상 [0, 0, 1]로 통일 (2D 렌더링에서는 Z축 법선)
        triangle180Normals.push(0, 0, 1);
    }

    // 270도 회전된 삼각형 (정점을 미리 회전)
    const triangle270Positions = [];
    const triangle270Normals = [];
    for(let i = 0; i < triangleBasePositions.length; i += 3) {
        // 270도 회전: (x, y) -> (y, -x)
        triangle270Positions.push(
            triangleBasePositions[i+1],    // y -> x
            -triangleBasePositions[i],     // -x -> y
            triangleBasePositions[i+2]     // z (그대로)
        );
        // 법선은 항상 [0, 0, 1]로 통일 (180도와 동일하게)
        triangle270Normals.push(0, 0, 1);
    }

    // 2. 원 (헬기 동체용)
    let circlePos = [];
    let circleNorm = [];
    const segs = 32;
    for(let i=0; i<segs; i++) {
        let t1 = (i/segs)*Math.PI*2;
        let t2 = ((i+1)/segs)*Math.PI*2;
        // 중심, 점1, 점2 (삼각형)
        circlePos.push(0,0,0); circlePos.push(Math.cos(t1), Math.sin(t1), 0); circlePos.push(Math.cos(t2), Math.sin(t2), 0);
        circleNorm.push(0,0,1); circleNorm.push(0,0,1); circleNorm.push(0,0,1);
    }

    // 3. 바다 (Triangle Strip) - 법선은 Y축(위) 향함
    let oceanPos = [];
    let oceanNorm = [];
    const seaSegs = 100;
    for(let i=0; i<=seaSegs; i++) {
        let x = (i/seaSegs)*12.0 -6.0; // -3 ~ +3
        // 윗점 (수면), 아랫점 (바닥)
        oceanPos.push(x, 0, 0);       oceanPos.push(x, -3, 0); 
        oceanNorm.push(0,1,0);        oceanNorm.push(0,1,0);
    }

    return {
        rect: createBuffers(rectPositions, rectNormals),
        circle: createBuffers(circlePos, circleNorm),
        ocean: createBuffers(oceanPos, oceanNorm, true), // Strip 모드
        triangle: createBuffers(trianglePositions, triangleNormals),
        triangle180: createBuffers(triangle180Positions, triangle180Normals),
        triangle270: createBuffers(triangle270Positions, triangle270Normals),       
    };
}

function createBuffers(pos, norm, isStrip=false) {
    let pBuf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, pBuf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(pos), gl.STATIC_DRAW);

    let nBuf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, nBuf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(norm), gl.STATIC_DRAW);

    return { p: pBuf, n: nBuf, count: pos.length/3, mode: isStrip ? gl.TRIANGLE_STRIP : gl.TRIANGLES };
}

// --- 초기화 ---
window.onload = function() {
    canvas = document.getElementById("gl-canvas");
    resizeCanvas();
    window.addEventListener("resize", resizeCanvas);

    gl = canvas.getContext("webgl");
    if (!gl) return alert("WebGL not supported");

    // 셰이더 로드 (Common/InitShaders.js 사용)
    program = initShaders(gl, "vs-blinn-phong", "fs-blinn-phong");
    if (program < 0) return;
    gl.useProgram(program);

    // 유니폼 위치 캐싱
    uniforms = {
        mvp: gl.getUniformLocation(program, "u_mvpMatrix"),
        model: gl.getUniformLocation(program, "u_modelMatrix"),
        normal: gl.getUniformLocation(program, "u_normalMatrix"),
        time: gl.getUniformLocation(program, "u_time"),
        eye: gl.getUniformLocation(program, "u_eyePosition"),
        heliPos: gl.getUniformLocation(program, "u_heliPosition"),
        heliH: gl.getUniformLocation(program, "u_heliHeight"),
        moonPos: gl.getUniformLocation(program, "u_moonPosition"),
        numLights: gl.getUniformLocation(program, "u_numLights"),
        debugMode: gl.getUniformLocation(program, "u_debugMode"),
        matAmb: gl.getUniformLocation(program, "u_material.ambient"),
        matDiff: gl.getUniformLocation(program, "u_material.diffuse"),
        matSpec: gl.getUniformLocation(program, "u_material.specular"),
        matShin: gl.getUniformLocation(program, "u_material.shininess"),
        alpha: gl.getUniformLocation(program, "u_alpha"), // 투명도
    };

    for(let i=0; i<MAX_LIGHTS; i++) {
        lightUniforms.push({
            type: gl.getUniformLocation(program, `u_lights[${i}].type`),
            pos: gl.getUniformLocation(program, `u_lights[${i}].position`),
            col: gl.getUniformLocation(program, `u_lights[${i}].color`),
            att: gl.getUniformLocation(program, `u_lights[${i}].attenuation`),
        });
    }

    // 버퍼 생성
    bufferInfo = createGeometry();

    // 속성 활성화
    gl.enableVertexAttribArray(gl.getAttribLocation(program, "a_position"));
    gl.enableVertexAttribArray(gl.getAttribLocation(program, "a_normal"));

    // 이벤트 연결
    document.getElementById("btnTakeoff").onclick = () => setHeliState(STATE.TAKEOFF);
    document.getElementById("btnLanding").onclick = () => setHeliState(STATE.LANDING);
    document.getElementById("btnReset").onclick = resetSim;
    document.getElementById("btnDebug").onclick = () => {
        state.debugMode = (state.debugMode + 1) % 5;
        const modes = ["정상", "전역Ambient만", "조명별 색상", "밝기값 시각화", "단계별 구분"];
        setStatus(`디버그 모드: ${modes[state.debugMode]} (${state.debugMode})`);
    };
    canvas.addEventListener("mousedown", spawnFlare);
    
    // 조명 토글 버튼 이벤트 연결
    document.getElementById("btnHelicopter").onclick = () => toggleLight("helicopter", "btnHelicopter");
    document.getElementById("btnShip1").onclick = () => toggleLight("ship1", "btnShip1");
    document.getElementById("btnShip4").onclick = () => toggleLight("ship4", "btnShip4");
    document.getElementById("btnVerticalLight").onclick = () => toggleLight("verticalLight", "btnVerticalLight");
    document.getElementById("btnFlares").onclick = () => toggleLight("flares", "btnFlares");
    
    // 초기 버튼 상태 업데이트
    updateButtonStates();

    gl.enable(gl.DEPTH_TEST);
    // Alpha blending 활성화 (투명도 사용)
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    requestAnimationFrame(loop);
};

function resizeCanvas() {
    canvas.width = window.innerWidth;
    canvas.height = window.innerHeight;
    if(gl) gl.viewport(0, 0, canvas.width, canvas.height);
}
const MOON_POS = [0.0, 2.2, 0.0]; // 2D 렌더링: Z = 0, 왼쪽 위 모서리 근처 
// --- 렌더링 루프 ---
function loop(now) {
    state.time = now * 0.001;
    updateLogic();

    // 화면 클리어 (짙은 밤하늘)
    gl.clearColor(0.1, 0.12, 0.2, 1.0);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);

    // 2D 렌더링: Orthographic projection 사용
    const aspect = canvas.width / canvas.height;
    const viewSize = 6.0; // 화면 크기 (높이 기준) - 바다를 포함하도록 확장
    const viewWidth = Math.max(viewSize * aspect, 6.0); // 최소 6.0 너비 보장 (바다 너비)
    const proj = ortho(-viewWidth/2, viewWidth/2, -viewSize/2, viewSize/2, -1.0, 1.0);
    const view = mat4(); // 2D에서는 view 행렬 불필요 (단위 행렬)
    const vp = mult(proj, view);

    // 전역 유니폼 업로드
    gl.uniform1f(uniforms.time, state.time);
    gl.uniform3fv(uniforms.eye, EYE_POS);
    gl.uniform3fv(uniforms.heliPos, [state.heliPos.x, state.heliPos.y, state.heliPos.z]);
    gl.uniform1f(uniforms.heliH, state.heliPos.y);
    // 디버그 모드: 0=정상, 1=전역ambient만, 2=조명별 색상, 3=밝기값 시각화, 4=단계별 구분
    gl.uniform1i(uniforms.debugMode, state.debugMode || 0);

    // 조명 업데이트 및 업로드
    updateLights();
    gl.uniform1i(uniforms.numLights, lights.length);
    lights.forEach((l, i) => {
        if(i >= MAX_LIGHTS) return;
        gl.uniform1i(lightUniforms[i].type, l.type);
        gl.uniform3fv(lightUniforms[i].pos, l.pos);
        gl.uniform3fv(lightUniforms[i].col, l.col);
        gl.uniform1f(lightUniforms[i].att, l.att);
    });

    // === 그리기 ===
    //밤하늘 배경 (투명도 조절 가능) - Z 좌표를 뒤로 설정하여 다른 객체들이 위에 그려지도록
    let mSky = mult(mat4(), translate(0, 0, -0.1)); // Z = -0.1로 설정 (배경은 뒤로)
    mSky = mult(mSky, scalem(viewWidth, viewSize, 1));
    drawMesh(bufferInfo.rect, mSky, vp, [0.05, 0.08, 0.12], 1.0, false, 0.8); // alpha: 0.8 (0.0~1.0)

    // 0. 달 (Moon) - 먼저 그려서 배경에
    let mMoon = mult(mat4(), translate(MOON_POS[0], MOON_POS[1], MOON_POS[2]));
    mMoon = mult(mMoon, scalem(0.5, 0.5, 1));
    // 더 진한 노란색으로 변경 ([1.0, 0.85, 0.2]) 및 자체 발광(shine=0)
    drawMesh(bufferInfo.circle, mMoon, vp, [1.0, 0.85, 0.2], 5.0, true); // 더 진한 노란색, 자체 발광
    gl.uniform3fv(uniforms.moonPos, MOON_POS);
    // 1. 바다 (Ocean)
    // 위치: y = -1.0 (화면 하단)
    let mOcean = mult(mat4(), translate(0, -1.0, 0));
    drawMesh(bufferInfo.ocean, mOcean, vp, [0.1, 0.3, 0.5], 0.8);


    // 2. 함선 (Ship) - 오른쪽 배치
    let mShip = mult(mat4(), translate(1.0, state.shipY, 0));
    let bob = Math.sin(state.time * 1.5) * 0.03;
    mShip = mult(mShip, translate(0, bob, 0));
    drawShip(mShip, vp);

    // 3. 헬리콥터 (Helicopter) - 보이는 경우에만 렌더링
    if(state.heliVisible) {
        let mHeli = mult(mat4(), translate(state.heliPos.x, state.heliPos.y, 0));
    // 호버링 시 흔들림
    if(state.heliMode !== STATE.LANDED) {
            mHeli = mult(mHeli, translate(0, Math.sin(state.time*5)*0.01, 0));
        // 착륙/이륙 시 약간 기울기
            if(state.heliMode === STATE.LANDING) mHeli = mult(mHeli, rotate(-0.05 * 180/Math.PI, [0, 0, 1]));
            if(state.heliMode === STATE.TAKEOFF) mHeli = mult(mHeli, rotate(0.05 * 180/Math.PI, [0, 0, 1]));
        }
        // scale down 효과는 항상 적용 (착륙 후에도 유지)
        mHeli = mult(mHeli, scalem(0.7, 0.7, 1.0));
        drawHelicopter(mHeli, vp);
    }

    // 4. 조명탄
    state.flares.forEach(f => {
        // 배에서 목표 위치로 보간
        let currentX = f.startX + (f.targetX - f.startX) * f.progress;
        let currentY = f.startY + (f.targetY - f.startY) * f.progress;
        
        // 이동 중일 때만 조명탄 렌더링 (도착 후에는 조명만)
        if(f.progress < 1.0) {
            // 이동 중: 조명탄 자체를 작게 표시
            let size = 0.08; // 작은 크기
            let m = mult(mat4(), translate(currentX, currentY, 0.0));
            m = mult(m, scalem(size, size, 1));
            
            // 빨간색 조명탄
            drawMesh(bufferInfo.circle, m, vp, [1.0, 0.2, 0.1], 0.0);
        }
    });

    requestAnimationFrame(loop);
}

// --- 객체 그리기 함수들 ---

function drawMesh(geo, model, vp, color, shine=32.0, selfIlluminated=false, alpha=1.0) {
    gl.bindBuffer(gl.ARRAY_BUFFER, geo.p);
    gl.vertexAttribPointer(gl.getAttribLocation(program, "a_position"), 3, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ARRAY_BUFFER, geo.n);
    gl.vertexAttribPointer(gl.getAttribLocation(program, "a_normal"), 3, gl.FLOAT, false, 0, 0);

    const mvp = mult(vp, model);
    const normMat = transpose(inverse(model));

    // WebGL API 호출 시에만 flatten으로 Float32Array 변환
    gl.uniformMatrix4fv(uniforms.mvp, false, flatten(mvp));
    gl.uniformMatrix4fv(uniforms.model, false, flatten(model));
    gl.uniformMatrix4fv(uniforms.normal, false, flatten(normMat));

    // 재질 설정 (단색 기반)
    //ambient조명 효과 달빛에 영향 없음,육안으로 영향을 받는 것은 헬리콥터 뿐
    if(selfIlluminated) {
        gl.uniform3fv(uniforms.matAmb, color); // ambient를 색상 그대로
        gl.uniform3fv(uniforms.matDiff, color);
        gl.uniform3fv(uniforms.matSpec, [0.0, 0.0, 0.0]); // 스펙큘러 없음
    } else {
    gl.uniform3fv(uniforms.matAmb, [color[0]*0.4, color[1]*0.4, color[2]*0.4]);
    gl.uniform3fv(uniforms.matDiff, color);
    gl.uniform3fv(uniforms.matSpec, [0.8, 0.8, 0.8]); // 흰색 스펙큘러
    }
    gl.uniform1f(uniforms.matShin, shine);
    gl.uniform1f(uniforms.alpha, alpha); // 투명도 설정

    // 투명한 객체는 depth buffer에 기록하지 않음 (뒤의 객체가 보이도록)
    if(alpha < 1.0) {
        gl.depthMask(false); // depth write 비활성화
    }

    gl.drawArrays(geo.mode, 0, geo.count);

    // depth write 복원
    if(alpha < 1.0) {
        gl.depthMask(true); // depth write 활성화
    }
}

function drawShip(mBase, vp) {
    // 선체
    let m = mult(mBase, scalem(2.0, 0.5, 1));
    drawMesh(bufferInfo.rect, m, vp, [0.3, 0.3, 0.35]);

    
    
    // 갑판 (살짝 위)
    m = mult(mBase, translate(0, 0.26, 0));
    m = mult(m, scalem(1.8, 0.05, 1));
    drawMesh(bufferInfo.rect, m, vp, [0.2, 0.2, 0.2]);


    // 왼쪽 삼각형 (선수) - 법선 방향 통일을 위해 회전 순서 조정
    m = mult(mBase, translate(-1.2, -0.05, 0));
    m = mult(m, scalem(0.6, 0.6, 1));
    drawMesh(bufferInfo.triangle180, m, vp, [0.2, 0.2, 0.2]);

    // 오른쪽 삼각형 (선수) - 같은 법선 방향을 유지하도록 회전 조정
    m = mult(mBase, translate(1.2, -0.05, 0));
    m = mult(m, scalem(0.6, 0.6, 1));
    drawMesh(bufferInfo.triangle270, m, vp, [0.2, 0.2, 0.2]);

    // 함교 (오른쪽)
    m = mult(mBase, translate(0.6, 0.4, 0));
    m = mult(m, scalem(0.4, 0.5, 1));
    drawMesh(bufferInfo.rect, m, vp, [0.4, 0.4, 0.45]);

    // H 마크 (노란색)
    m = mult(mBase, translate(0, 0.28, 0.01));
    m = mult(m, scalem(0.3, 0.05, 1));
    drawMesh(bufferInfo.rect, m, vp, [1.0, 0.9, 0.0], 10.0);

    // 배의 고정 조명들 (작은 원형 조명)
    // 왼쪽 선미
    m = mult(mBase, translate(-0.8, 0.15, 0.02));
    m = mult(m, scalem(0.08, 0.08, 1));
    drawMesh(bufferInfo.circle, m, vp, [1.0, 0.9, 0.6], 1.0); // 따뜻한 흰색, 자체 발광
    
    // 오른쪽 선미
    m = mult(mBase, translate(-0.8, -0.15, 0.02));
    m = mult(m, scalem(0.08, 0.08, 1));
    drawMesh(bufferInfo.circle, m, vp, [1.0, 0.9, 0.6], 0.0);
    
    // 함교 왼쪽
    m = mult(mBase, translate(0.4, 0.3, 0.02));
    m = mult(m, scalem(0.06, 0.06, 1));
    drawMesh(bufferInfo.circle, m, vp, [1.0, 0.9, 0.6], 0.0);
    
    // 함교 오른쪽
    m = mult(mBase, translate(0.8, 0.3, 0.02));
    m = mult(m, scalem(0.06, 0.06, 1));
    drawMesh(bufferInfo.circle, m, vp, [1.0, 0.9, 0.6], 0.0);
}

function drawHelicopter(mBase, vp) {
    // 동체 (메인)
    let m = mult(mBase, scalem(0.4, 0.30, 0.5));
    m = mult(m, translate(0, 0, -0.1));
    drawMesh(bufferInfo.circle, m, vp, [0.3, 0.4, 0.2]);

    // 동체 하단 (약간 더 어두운 색으로 깊이감)
    m = mult(mBase, translate(0, -0.1, 0));
    m = mult(m, scalem(0.35, 0.2, 1));
    drawMesh(bufferInfo.circle, m, vp, [0.25, 0.35, 0.15]);

    m = mult(mBase, translate(0, 0.1, 0));

    // 조종석 창문 (투명한 느낌)
    m = mult(mBase, translate(0.05, 0.17, 0.01));
    m = mult(m, scalem(0.15, 0.12, 1));
    drawMesh(bufferInfo.circle, m, vp, [0.1, 0.12, 0.2], 50.0);

    // 착륙대/스키드 (왼쪽)
    m = mult(mBase, translate(-0.15, -0.30, 0));
    m = mult(m, scalem(0.15, 0.03, 1));
    drawMesh(bufferInfo.rect, m, vp, [0.2, 0.25, 0.15]);

    // 착륙대/스키드 (오른쪽)
    m = mult(mBase, translate(0.15, -0.30, 0));
    m = mult(m, scalem(0.15, 0.03, 1));
    drawMesh(bufferInfo.rect, m, vp, [0.2, 0.25, 0.15]);

    // 착륙대 연결부 (동체와 연결)
    m = mult(mBase, translate(-0.15, -0.2, 0));
    m = mult(m, scalem(0.02, 0.08, 1));
    drawMesh(bufferInfo.rect, m, vp, [0.15, 0.2, 0.1]);
    m = mult(mBase, translate(0.15, -0.2, 0));
    m = mult(m, scalem(0.02, 0.08, 1));
    drawMesh(bufferInfo.rect, m, vp, [0.15, 0.2, 0.1]);

    // 꼬리 빔 (메인)
    m = mult(mBase, translate(-0.4, 0.0, 0));
    m = mult(m, rotate(0.2 * 180/Math.PI, [0, 0, 1]));
    m = mult(m, scalem(0.6, 0.08, 1));
    drawMesh(bufferInfo.rect, m, vp, [0.25, 0.35, 0.15]);

    // 꼬리 빔 상단 (디테일)
    m = mult(mBase, translate(-0.5, 0.05, 0));
    m = mult(m, rotate(0.2 * 180/Math.PI, [0, 0, 1]));
    m = mult(m, scalem(0.3, 0.05, 1));
    drawMesh(bufferInfo.rect, m, vp, [0.2, 0.3, 0.12]);

    // 메인 로터 허브 (중심)
    m = mult(mBase, translate(0, 0.2, 0));
    m = mult(m, scalem(0.08, 0.08, 1));
    drawMesh(bufferInfo.circle, m, vp, [0.15, 0.2, 0.1]);

    // 메인 로터 블레이드는 "앞뒤 피칭 진동"만 보이게: 360도 회전(X), 항상 앞뒤로만 미세하게 움직임
    // 2D 렌더링에서는 X축 회전이 보이지 않으므로, 블레이드 두께와 위치로 피칭 표현
    
    // 피칭 각도(라디안, ±10도 = ±0.175 라디안)
    let bladePitchRad = Math.sin(state.time * 14) * (10 * Math.PI / 180); // ±10도를 라디안으로
    // 피칭에 따른 블레이드 두께 변화 (피칭이 클수록 두껍게 보임)
    let bladeThickness = 0.02 + Math.abs(bladePitchRad) * 0.3; // 기본 0.08 + 피칭에 따른 변화
    // 피칭에 따른 Y 위치 미세 조정 (앞뒤 움직임 표현)
    let bladeYOffset = bladePitchRad * 0.1; // 피칭에 따라 위아래로 미세하게 이동

    // 메인 로터 블레이드 1 (수평, 피칭 효과)
    m = mult(mBase, translate(0, 0.3 + bladeYOffset, 0));
    m = mult(m, rotate(185, [0, 0, 1]));
    m = mult(m, scalem(1.1, bladeThickness, 1));
    drawMesh(bufferInfo.rect, m, vp, [0.1, 0.1, 0.1]);

    // 메인 로터 블레이드 2 (정반대, 반대 피칭)
    m = mult(mBase, translate(0, 0.3 - bladeYOffset, 0)); // 반대 방향 Y 오프셋
    m = mult(m, rotate(175, [0, 0, 1])); // 수평 반대 방향 (180도, Z축 회전 - 2D에서 보임)
    m = mult(m, scalem(1.1, bladeThickness, 1));
    drawMesh(bufferInfo.rect, m, vp, [0.1, 0.1, 0.1]);

    // 테일 로터 허브
    m = mult(mBase, translate(-0.7, 0.0, 0.01));
    m = mult(m, scalem(0.06, 0.06, 1));
    drawMesh(bufferInfo.circle, m, vp, [0.15, 0.2, 0.1]);

    // 테일 로터 (회전)
    m = mult(mBase, translate(-0.7, 0.0, 0.01));
    m = mult(m, rotate(state.rotorAngle * 1.5, [0, 0, 1]));
    let scaleX = Math.cos(state.rotorAngle*1.5) * 0.1 + 0.02;
    m = mult(m, scalem(0.05, 0.3, 1));
    drawMesh(bufferInfo.rect, m, vp, [0.2, 0.2, 0.2]);

    // 전면 조명 (헬리콥터 앞쪽)
    m = mult(mBase, translate(0.3, 0.01, 0.01));
    m = mult(m, scalem(0.05, 0.05, 1));
    drawMesh(bufferInfo.circle, m, vp, [1.0, 0.95, 0.8], 0.0, true); // 자체 발광

}


// --- 로직 업데이트 ---
function updateLogic() {
    // 헬기 이동 (헬리콥터가 보일 때만)
    if(state.heliVisible) {
    let dx = state.heliTarget.x - state.heliPos.x;
    let dy = state.heliTarget.y - state.heliPos.y;
    
    if(state.heliMode === STATE.LANDING || state.heliMode === STATE.TAKEOFF) {
        // 부드러운 이동 (Lerp)
        state.heliPos.x += dx * 0.015;
        state.heliPos.y += dy * 0.015;
        state.rotorAngle += 1.2; // 고속 회전

        // 목표 도달 체크
        if(Math.sqrt(dx*dx + dy*dy) < 0.05) {
            if(state.heliMode === STATE.LANDING) {
                state.heliMode = STATE.LANDED;
                setStatus("착륙 완료 (Landed)");
                } else if(state.heliMode === STATE.TAKEOFF) {
                    // 이륙 완료: 화면 밖으로 사라짐
                state.heliMode = STATE.HOVERING;
                    // 화면 밖으로 완전히 이동
                    state.heliPos.x = state.heliTarget.x;
                    state.heliVisible = false; // 화면 밖으로 사라짐
                    setStatus("이륙 완료 - 화면 밖으로 이동");
            }
        }
    } else if (state.heliMode === STATE.HOVERING) {
            // 호버링 중: 목표 위치로 이동
            state.heliPos.x += dx * 0.015;
            state.heliPos.y += dy * 0.015;
        state.rotorAngle += 1.2;
            
            // 목표 위치 도달 체크
            if(Math.sqrt(dx*dx + dy*dy) < 0.05) {
                // 목표 위치 도달
                state.heliPos.x = state.heliTarget.x;
                state.heliPos.y = state.heliTarget.y;
            }
    } else {
        state.rotorAngle += 0.1; // 천천히 회전
        }
    }

    // 조명탄 업데이트
    for(let i=state.flares.length-1; i>=0; i--) {
        let f = state.flares[i];
        
        // 진행도 업데이트 (배에서 목표 위치로 이동)
        f.progress += 0.02; // 이동 속도
        if(f.progress > 1.0) f.progress = 1.0;
        
        // 반짝임 효과를 위한 시간 업데이트
        f.time += 0.1;
        
        // 생명력 감소 (도착 후 서서히 사라짐)
        if(f.progress >= 1.0) {
            // 목표 위치에 도착한 후 서서히 사라짐
            f.life -= 0.008;
            
            // 조명탄이 도착해서 터졌음을 표시
            if(!state.flareExploded) {
                state.flareExploded = true;
            }
        } else {
            // 이동 중에는 생명력 유지
            f.life = 1.0;
        }
        
        if(f.life <= 0) state.flares.splice(i, 1);
    }
    
    // 조명탄이 터진 후 헬리콥터 등장
    if(state.flareExploded && !state.heliVisible) {
        const aspect = canvas.width / canvas.height;
        const viewSize = 6.0;
        const viewWidth = Math.max(viewSize * aspect, 6.0);
        
        // 왼쪽 화면 밖에서 시작
        state.heliPos.x = -viewWidth/2 - 2.0;
        state.heliPos.y = 2.5;
        // 목표 위치: 왼쪽 위 모서리 근처
        state.heliTarget.x = -2.5;
        state.heliTarget.y = 2.5;
        state.heliMode = STATE.HOVERING;
        state.heliVisible = true;
    }
}

function updateLights() {
    lights = [];

    // 1. 헬기 하단 조명 (Point) - 바닥을 비춤 (헬리콥터가 보일 때만)
    if(lightStates.helicopter && state.heliVisible) {
        // 헬리콥터 바로 아래에 위치하고, 더 자연스러운 조명 효과를 위해 조정
        let heliLightY = state.heliPos.y - 0.15; // 헬리콥터 바로 아래
        let heliLightZ = 0.0; // 바닥과 같은 평면
        // 조명 강도를 조정하여 더 자연스럽게 (헬기가 낮을수록 더 밝게)
        let lightIntensity = Math.max(0.3, 1.0 - (state.heliPos.y + 0.8) / 2.0);
        lights.push({ 
            type: 1, 
            pos: [state.heliPos.x, heliLightY, heliLightZ], 
            col: [0.85 * lightIntensity, 0.9 * lightIntensity, 0.95 * lightIntensity], // 자연스러운 흰색 계열, 강도 조절
            att: 1.0 
        });
    }

    // 2. 함선 고정 조명들 (Point) - 깜박임 없이 고정 (강도 감소)
    let shipX = 1.0;
    let shipY = state.shipY;
    let shipLightIntensity = 0.4; // 조명 강도 감소 (1.0 -> 0.4)
    if(lightStates.ship1) {
        lights.push({ type: 1, pos: [shipX - 0.8, shipY + 0.15, 0.0], col: [1.0 * shipLightIntensity, 0.9 * shipLightIntensity, 0.6 * shipLightIntensity], att: 1.0 }); // 왼쪽 선미 (2D: Z = 0)
    }
    if(lightStates.ship4) {
        lights.push({ type: 1, pos: [shipX + 0.8, shipY + 0.3, 0.0], col: [1.0 * shipLightIntensity, 0.9 * shipLightIntensity, 0.6 * shipLightIntensity], att: 1.0 }); // 함교 오른쪽 (2D: Z = 0)
    }

    // 3. 달 바로 아래만 비추는 수직 조명
    if(lightStates.verticalLight) {
        // 달 바로 아래에 집중된 조명 (하나만, 강한 감쇠)
        let verticalLightIntensity = 0.3; // 밝기 절반 (0.6 -> 0.3)
        
        // 달 바로 아래에 조명 배치 (y 좌표를 달보다 낮게)
        let moonX = MOON_POS[0]; // 달의 x 좌표
        lights.push({ 
            type: 1, 
            pos: [moonX, 2.2, 0.0], // 달 바로 아래
            col: [1.0 * verticalLightIntensity, 0.9 * verticalLightIntensity, 0.6 * verticalLightIntensity], // 배 조명과 같은 색상
            att: 2.0  // 강한 감쇠로 범위를 좁게 (2.0 = 강한 감쇠)
        });
    }

    // 4. 조명탄 조명 효과
    if(lightStates.flares) {
        state.flares.forEach(f => {
            // 배에서 목표 위치로 보간
            let currentX = f.startX + (f.targetX - f.startX) * f.progress;
            let currentY = f.startY + (f.targetY - f.startY) * f.progress;
            
            if(f.progress < 1.0) {
                // 이동 중: 조명탄 주위만 밝게 (작은 범위의 밝은 조명) - 강도 감소
                let lightIntensity = 1.0; // 2.0 -> 1.0
                lights.push({ 
                    type: 1, 
                    pos: [currentX, currentY, 0.0], // 조명탄 위치
                    col: [1.0 * lightIntensity, 0.3 * lightIntensity, 0.1 * lightIntensity], // 빨간색 계열
                    att: 1.0 
                });
            } else {
                // 도착 후: 클릭 위치 주변을 더 밝게 렌더링 (넓은 범위) - 강도 감소
                // 목표 위치에 도착했을 때
                let lightIntensity = f.life * 1.5; // 3.0 -> 1.5, life에 따라 서서히 감소
                
                // 중심 조명 (가장 밝게)
                lights.push({ 
                    type: 1, 
                    pos: [f.targetX, f.targetY, 0.0], // 목표 위치
                    col: [1.0 * lightIntensity, 0.3 * lightIntensity, 0.1 * lightIntensity], // 빨간색 계열
                    att: 1.0 
                });
                
                // 주변 조명들: 더 넓은 범위를 밝게 (4방향으로 배치)
                let radius = 0.4; // 주변 조명 반경
                let positions = [
                    [f.targetX + radius, f.targetY, 0.0],      // 오른쪽
                    [f.targetX - radius, f.targetY, 0.0],      // 왼쪽
                    [f.targetX, f.targetY + radius, 0.0],      // 위
                    [f.targetX, f.targetY - radius, 0.0]       // 아래
                ];
                
                positions.forEach(pos => {
                    lights.push({ 
                        type: 1, 
                        pos: pos, 
                        col: [0.6 * lightIntensity, 0.2 * lightIntensity, 0.05 * lightIntensity], // 주변 조명 (약간 어둡게)
                        att: 1.0 
                    });
                });
            }
        });
    }
}

// 벡터 정규화 헬퍼 함수
function normalize(v) {
    let len = Math.sqrt(v[0]*v[0] + v[1]*v[1] + v[2]*v[2]);
    if (len === 0) return [0, 0, 0];
    return [v[0]/len, v[1]/len, v[2]/len];
}

// --- 유틸리티 ---
function setHeliState(s) {
    if(s === STATE.LANDING && state.heliMode === STATE.HOVERING) {
        state.heliMode = s;
        state.heliTarget = { x: 0.7, y: -0.4, z: 0.0 }; // 함선 근처 (오른쪽 아래 모서리)
        setStatus("착륙 중...");
    } else if(s === STATE.TAKEOFF && state.heliMode === STATE.LANDED) {
        state.heliMode = s;
        // 이륙 시 사선으로 오른쪽 위 화면 밖으로 이동
        const aspect = canvas.width / canvas.height;
        const viewSize = 6.0;
        const viewWidth = Math.max(viewSize * aspect, 6.0);
        // 배 위치에서 오른쪽 위로 사선 이동
        state.heliTarget = { 
            x: viewWidth/2 + 2.0,  // 오른쪽 화면 밖
            y: viewSize/2 + 1.0,   // 위쪽 화면 밖
            z: 0.0 
        };
        setStatus("이륙 중...");
    }
}

function resetSim() {
    state.heliMode = STATE.HOVERING;
    const aspect = canvas.width / canvas.height;
    const viewSize = 6.0;
    const viewWidth = Math.max(viewSize * aspect, 6.0);
    state.heliPos = { x: -viewWidth/2 - 2.0, y: 2.5, z: 0.0 }; // 왼쪽 화면 밖에 숨김
    state.heliTarget = { x: -2.5, y: 2.5, z: 0.0 }; // 목표 위치
    state.heliVisible = false; // 초기에는 숨김
    state.rotorAngle = 0;
    state.flares = [];
    state.flareExploded = false; // 조명탄 터짐 상태 리셋
    setStatus("리셋됨");
}

function setStatus(msg) { document.getElementById("status").innerText = "상태: " + msg; }

function toggleLight(lightName, buttonId) {
    lightStates[lightName] = !lightStates[lightName];
    updateButtonState(buttonId, lightStates[lightName]);
}

function updateButtonState(buttonId, isOn) {
    const btn = document.getElementById(buttonId);
    if(isOn) {
        btn.style.background = "#444";
        btn.style.opacity = "1.0";
    } else {
        btn.style.background = "#222";
        btn.style.opacity = "0.5";
    }
}

function updateButtonStates() {
    updateButtonState("btnHelicopter", lightStates.helicopter);
    updateButtonState("btnShip1", lightStates.ship1);
    updateButtonState("btnShip4", lightStates.ship4);
    updateButtonState("btnVerticalLight", lightStates.verticalLight);
    updateButtonState("btnFlares", lightStates.flares);
}

function spawnFlare(e) {
    let r = canvas.getBoundingClientRect();
    // 클릭 위치를 월드 좌표로 변환
    const aspect = canvas.width / canvas.height;
    const viewSize = 6.0;
    const viewWidth = Math.max(viewSize * aspect, 6.0);
    
    let targetX = ((e.clientX - r.left) / r.width - 0.5) * viewWidth;
    let targetY = -((e.clientY - r.top) / r.height - 0.5) * viewSize;
    
    // 배 위치에서 발사 (배 위치: shipX = 1.0, shipY = state.shipY)
    let startX = 1.0;
    let startY = state.shipY;
    
    // 조명탄 생성: 배에서 시작해서 클릭 위치로 이동
    state.flares.push({
        startX: startX,
        startY: startY,
        targetX: targetX,
        targetY: targetY,
        progress: 0.0, // 0.0 (배) -> 1.0 (목표 위치)
        life: 1.0,     // 생명력 (1.0 -> 0.0)
        time: 0.0      // 반짝임 효과를 위한 시간
    });
    
    // 조명탄 발사 시에는 헬리콥터를 나타나게 하지 않음 (조명탄이 터진 후에 나타남)
}

// MV.js 함수들을 직접 사용
// 내부적으로는 일반 JavaScript 배열(행렬)을 사용하고,
// WebGL API 호출 시에만 flatten()으로 Float32Array 변환
