/* STOP_PLANS_V1: 효율팀 > 기동/정지 > 절차서 > '비상 정지 계획' 탭 내용(12-25 사용자 요청)
   "절차서의 비정상운전 절차서를 참고해서 각 상황이 생기면 어떻게 조치하고 어떻게 정지하면 되는지 정지계획을 — 정상운전 중에 정지해야 할 상황만 추려서"
   근거(항목마다 src로 적음):
   - 6장 = 운전 매뉴얼 6장 운전 이상(Operation Upsets) 번역 — 절차서 '비정상 운전' 탭(startup-upsets-data.js)
   - 정지 지침서 = CFBC Boiler 정지 운전 지침서 PGE-PSM-410 Rev.2(2025-07-12) — 4. 보일러 정지 절차, 4.3 Shut Down Procedure, 5. 비상 정지
   - TBN Trip 지침서 = TBN Generator Trip 비상대응운전지침서 Rev.1(2025-06-30)
   - 훈련 = 비상모의훈련 보고서 2026-07-21 ~ 11-23(1~4파트, 18건) — 정지까지 간 훈련(Black Out 4건, BFP All Trip, TBN Trip 4건)
   - 실적 = CURVE 긴급정비 정지 실적 표준(2024~ 5건, DataPARC Cyclone 출구 중간값) — 예상 시점(est)과 Tie-out
   단계 모양은 절차서 탭(startup-procedure-data.js)과 같다: { min, pre, no, name, data, blocks } + 이 탭만 쓰는 칸
   - at: 분 대신 시간 칸에 보이는 글(판단 · 정지 직후 · 복전 뒤 …) — 기준 시각 계산·지금 단계에서는 빠진다
   - est: 분이 실적·훈련으로 잡은 예상이라 '약'을 붙인다
   - blocks[].src: 그 줄의 근거(작은 회색 글)
   12-25 15:26 사용자 결정(STOP_PLANS_V2): 냉각 속도 = 정식 절차서(6장)대로 가능한 한 빨리 500℃ 미만(엑셀 냉각속도 표는 안 씀),
   회 누출 뒤 Fan = 맡김 → Fan·Blower 정지 + I.D Fan 최소(음압)로 누출부터 멈추고 강제 냉각, 한 호기 표준 정지 = 맡김 → 4.3 온도 조건·작업 그대로(시각은 예상),
   Coal Feeder 정지 순서 = 지침서 문구 그대로(감발 4.1.6 · 650℃ 4.3)
   12-25 16:27 사용자(STOP_PLANS_V3): 상황 이름은 영어로(풀어 쓰기 — Water Wall · FBHE Evaporator · SH3·Reheater · FBHE Superheater · Economizer ·
   Ash Leak · BFP All Trip · Black Out · TBN Trip, 묶음 이름·설명 글은 그대로), 튜브 누설 급수 = 정식 절차서(6장) 그대로(수냉벽·FBHE 증발기 최대 급수,
   절탄기 MANUAL) + 'FBHE 증발기는 경험상 최소 100톤(t/h) 이상 공급'(현장 경험 메모)
   12-25 17:08 사용자(STOP_PLANS_V4): 문헌 조사 결과(급수량 = Drum 수위 기준 · 수위를 잃으면 급수 중단 · Fan 재기동은 베드 위 공기부터)와
   첨부 압력부 목록의 튜브 설계 온도(DESIGN TEMP.)를 튜브 누설 계획 0분 단계에 참고 메모로 — 6장 조치 문장은 그대로 */
(function (root) {
  'use strict';
  const freeze = value => {
    if (value && typeof value === 'object') { Object.values(value).forEach(freeze); Object.freeze(value); }
    return value;
  };
  const item = (t, src = '') => (src ? { k: 'item', t, src } : { k: 'item', t });
  const note = (t, src = '') => (src ? { k: 'note', t, src } : { k: 'note', t });

  /* ---------------- 여러 계획이 같이 쓰는 단계 ---------------- */
  // 튜브 누설: 보고와 정지 방식(정지 지침서 5.2 — 급격하면 즉시, 서서히면 감발 후)
  const decide = (no, extra = []) => ({
    pre: true, at: '판단', no, name: '보고 · 정지 방식 결정',
    blocks: [
      item('1) [파트장] 설비운영팀장 보고 → 정지 결정', '훈련'),
      item('2) 급격한 변화면 원인 파악 즉시 정지 — 제어 판넬 Emergency button', '정지 지침서 5.2.1·5.2.2'),
      item('3) 서서히 진행되면 빠르게 보고하고 부하를 감발한 뒤 안정적으로 정지', '정지 지침서 5.2.3'),
      ...extra,
      note('※ 정지할 보일러가 Lead면 UMC에서 다른 호기로 Lead 변경', '정지 지침서 3.1.2'),
      note('※ 운전 상태를 명확히 파악하지 못하면 위험을 감수하지 말고 트립', '6장 6.1')
    ]
  });
  // 보일러를 세운 뒤: 연료 계통 화재 방지 · 다른 호기 · 연락
  const afterStop = (no, at = '정지 직후') => ({
    at, no, name: '연료 계통 · 다른 호기 · 연락',
    blocks: [
      item('1) [현장] Coal·Bio Feeder Manual Slide Gate Close, 유기성 고형연료 투입 정지 확인 — Feeder·Chute 온도가 오르면 발화 위험', '훈련'),
      item('2) [TGO·BCO] 다른 호기·터빈 운전과 공정 증기 공급 확인 — 실적: 다른 호기 Load 약 95%, 발전량 약 70 MW', '실적'),
      item('3) [파트장] 기계팀(점검)·전기제어팀 연락, 공정 증기에 영향이 있으면 사업개발팀(수요처 안내), 환경팀(주 보일러 정지 Cleansys 등록)', '훈련')
    ]
  });
  const tripCheck = n => item(`${n}) [BCO] 보일러 Trip이면 I.D Fan Forcing 여부·Lube Oil Pump 기동 확인`, '정지 지침서 5.1');
  const tieOut = n => item(`${n}) [BCO·TGO] 해당 호기 Tie-out(Main Steam Supply MOV Close) — 다른 호기·터빈은 운전 유지`, '실적');
  // 빠른 냉각(수냉벽·절탄기): 연소로 500℃ 미만 — 예상 시점은 실적 Cyclone 출구 0시 826 → 2h 519 → 3h 475℃(약 2.4시간)
  const below500 = no => ({
    min: 150, est: true, no, name: '연소로 500℃ 미만',
    data: [['연소로 온도', '< 500 ℃'], ['예상 (Cyclone 출구 실적)', '2h 519 · 3h 475 ℃']],
    blocks: [
      item('1) Fan·Blower 운전을 이어 가며 연소로 500℃ 미만 확인', '6장'),
      note('※ 냉각 속도는 정식 절차서(6장)대로 가능한 한 빨리 500℃ 미만 — 엑셀 긴급정비 커브의 냉각속도 표(600℃까지 최대 100℃/h)는 쓰지 않음', '6장')
    ]
  });
  // 긴급정비 냉각·정비(실적 주요 작업)
  const coolEmergency = (no, extra = []) => ({
    at: '냉각 뒤', no, name: '냉각 · 정비 준비',
    blocks: [
      item('1) 장기 정지 절차에 따라 정지 운전을 이어 간 뒤 냉각 운전', '6장'),
      item('2) 실적 주요 작업(참고): 1h 강제 냉각·Bed Ash Cooler 배출·SCR 정지 → 8h FBHE Manhole 개방·유동사 배출 시작 → 12h Drum 충수·배수로 강제 냉각 → 20h FBHE 유동사 배출 완료', '실적'),
      ...extra,
      item(`${3 + extra.length}) Combustor 내부 약 50℃ 이하에서 진입 점검`, '정지 지침서 4.2.6'),
      note('※ 온도·작업 시각 계획은 CURVE 정지 [새 계획] → 긴급정비 정지 → 비상 정지 계획(같은 이름 단추)')
    ]
  });
  // 표준 정지(과열기3·재열기, FBHE 과열기): 감발 → 정지 지침서 4.3 Shut Down Procedure(Cyclone 출구 온도 기준 시각)
  const loadDown = no => ({
    pre: true, at: '0분 전', no, name: '부하 감발',
    blocks: [
      item('1) UMC "PLANT BLR MASTER" Auto → Manual, TBN Follow에서 분당 1~2 MW로 감발, 해당 호기 BLR MASTER 100% → 40%', '정지 지침서 4.1'),
      item('2) 급수·연료·공기 균형을 보며 서서히 — Main Steam Flow 25% 이하에서 Drum Level 3요소 → 1요소(LCV 100% → 30%) Auto 확인', '정지 지침서 4.1.3·4.1.4'),
      item('3) Coal Feeder는 가급적 가운데 B·C 정지 뒤 바깥 A·D — Feeder 온도가 오르면 빨리 배출하고 정지, Outlet Slide Gate 모두 Close', '정지 지침서 4.1.6·4.1.7'),
      note('※ 비상 정지 때는 Soot Blowing 안 함', '정지 지침서 3.1.1'),
      note('※ 감발 순서·운전 값은 [Shut Down] 탭')
    ]
  });
  const standardSteps = first => [
    {
      min: 120, no: String(first), name: '650℃ — Coal Feeder 정지 · Start-up Burner 점화',
      data: [['Cyclone 출구', '650 ℃'], ['P.A·S.A Fan 부하', '40% 이하']],
      blocks: [
        item('1) Coal Feeder B(또는 C) 정지 때 Start-up Burner C(또는 B) 점화 — A·D는 미리 정지', '정지 지침서 4.3'),
        item('2) Limestone·SDA System 정지', '정지 지침서 4.3'),
        item('3) Bed Ash Handling 계속, P.A·S.A Fan 부하 40% 이하(Inlet Damper Manual — Bed Temp 급강하 방지)', '정지 지침서 4.3'),
        note('※ 버너 점화 전 Leak Test, 연소실 650℃ 이상이면 Purge 생략', '정지 지침서 4.2')
      ]
    },
    {
      min: 180, no: String(first + 1), name: '550℃ — Start-up Burner 소화',
      data: [['Cyclone 출구', '550 ℃']],
      blocks: [
        item('1) Start-up Burner 소화 — Cooling Down 계속, SCR System 정지', '정지 지침서 4.3'),
        item('2) 통풍 계통 부하 최소로 Bed Ash Handling 계속, Bed Ash Cooler Full Speed', '정지 지침서 4.3')
      ]
    },
    {
      min: 1320, no: String(first + 2), name: '170℃ — Drum 감압 · 배수',
      data: [['Cyclone 출구', '170 ℃']],
      blocks: [
        item('1) 통풍 계통을 계속 돌려 Combustor·FBHE 냉각', '정지 지침서 4.3'),
        item('2) HP-Bypass Throttle Open → Drum 압력 Down', '정지 지침서 4.3'),
        item('3) 노내·FBHE 냉각 위해 Drum Drain과 BFP 급수 병행', '정지 지침서 4.3')
      ]
    },
    {
      min: 1380, no: String(first + 3), name: '150℃ — FBHE Manhole 개방',
      data: [['Cyclone 출구', '150 ℃'], ['Back Pass Inlet', '0 mmH₂O']],
      blocks: [
        item('1) FBHE M/H Open, FBHE Blower 기동하며 FBHE 하부 Drain 시작', '정지 지침서 4.3'),
        item('2) P.A·S.A Fan, Seal Pot Blower 정지 — I.D Fan·FBHE Blower는 운전', '정지 지침서 4.3')
      ]
    },
    {
      min: 1620, no: String(first + 4), name: '70℃ — Combustor Manhole 개방 · 자연 냉각',
      data: [['Cyclone 출구', '70 ℃']],
      blocks: [
        item('1) Combustor M/H Open, FBHE 하부 Drain 계속, 통풍 계통 전체 정지 → 자연 냉각', '정지 지침서 4.3'),
        item('2) Combustor·FBHE 내화재 점검 — Combustor 내부 약 50℃ 이하에서 진입', '정지 지침서 4.3·4.2.6')
      ]
    }
  ];
  // 표준 정지(12-25 결정): 한 호기만 세워도 4.3의 온도 조건·작업 그대로 — 시각은 예상, 실제는 Cyclone 출구 온도로 판단
  const STD_TIME = '분 = 정지 지침서 4.3 Shut Down Procedure 시각(예상) — 한 호기만 세울 때도 Cyclone 출구 온도 조건(650·550·170·150·70℃)으로 판단';
  const oneUnit = note('※ 한 호기만 세울 때도 4.3의 온도 조건·작업을 그대로 따르고 시각은 예상으로 봄 — 4.3의 \'Turbine 정지 후 Bypass\'는 해당 호기 Tie-out → Bypass로 읽음', '정지 지침서 4.3');
  // 12-25 17:08: 급수·Fan 재기동 문헌 메모와 튜브 설계 온도(압력부 목록 GSPC-104-HA-GAD-M-501 Rev.F As-built 3쪽 Pressure Part List)
  const feedLevel = (extra = '') => note(`※ 급수량은 Drum 수위로 판단${extra}: 수위가 보이는 동안 넣어 수위를 지키고(상한 BMCR 297 t/h), 최대로 넣어도 수위가 수위계에서 사라지면 급수를 멈추고 식힘 — 과열된 튜브에 물을 넣지 않음`, '문헌 · 기동 지침서');
  const fanRestart = blower => note(`※ ${blower ? 'Fan·Blower가' : 'Fan이'} 멈춘 채 누설이 이어졌으면 다시 돌릴 때 S.A(베드 위)부터 — 배가스 습도가 떨어진 뒤 P.A${blower ? '·FBHE Blower' : ''}(유동화): 2019년 독일 CFB에서 노에 쌓인 물이 유동화 순간 증발해 폭발`, '문헌');
  const tubeTemp = text => note(`※ 튜브 설계 온도: ${text}`, '압력부 목록');
  const leakAlso = (n, fbhe = false) => item(`${n}) 함께 볼 것: Make-up 량 비정상 증가 · I.D Fan Damper 개도 동시 Open · Back Pass 양압 순간 변화 · Tube Leak Detector 알람 · Bed·FBHE 온도 변화${fbhe ? ' — FBHE 튜브는 주변 Bed가 비산해 그 Section Air Flow가 눈에 띄게 늘어남' : ''}`, '정지 지침서 5.2');

  root.GSStartupStopPlanData = freeze({
    source: {
      title: '비상 정지 계획',
      made: '2026-12-25',
      status: '초안 · 보기 전용',
      scope: '정상 운전 중 보일러·터빈을 세워야 하는 상황',
      docs: [
        ['6장', '운전 매뉴얼 6장 운전 이상(Operation Upsets) 번역 — 절차서 \'비정상 운전\' 탭'],
        ['정지 지침서', 'CFBC Boiler 정지 운전 지침서 PGE-PSM-410 Rev.2 (2025-07-12)'],
        ['TBN Trip 지침서', 'TBN Generator Trip 비상대응운전지침서 Rev.1 (2025-06-30)'],
        ['훈련', '비상모의훈련 보고서 2026-07-21 ~ 11-23 (1~4파트)'],
        ['실적', 'CURVE 긴급정비 정지 실적 표준 (2024~ 5건, DataPARC Cyclone 출구 중간값)'],
        ['기동 지침서', 'CFBC Boiler 기동 운전 안전운전지침서 (2025-06-30) — BMCR 급수 297.41 t/h · 급수 FCV · Drum 수위 HH 175 / LL −262 mm'],
        ['압력부 목록', 'Pressure Part Arrangement Drawing GSPC-104-HA-GAD-M-501 Rev.F (As-built 2018-06-21) 3쪽 Pressure Part List — 튜브 설계 온도(DESIGN TEMP.)'],
        ['문헌', '튜브 누설 급수 = Drum 수위 기준(발전 보일러 운전 지침 · 중국 TSG 11-2020), CFB 정전 뒤 튜브 온도 해석(Deng 외 2019·2022·2024), CFB 물 유입 폭발(Egan 외 2020, Chem. Eng. Trans. 82)'],
        ['현장 경험', '운전원 경험 (12-25 사용자 확인)']
      ],
      // 정지 없이 복구했거나 정상 운전이 아닐 때의 훈련(이 탭에서 뺌)
      left: [
        '정지 없이 복구: Turbo Air Compressor Trip(07-31·09-30), IA Line 파손(10-26), Limestone Rotary Feeder Stall(10-28), Cooling Tower Riser Pipe 파손(08-29 · 부하 감발), 주 제어실 할로겐 가스 방출(09-23 · 대피)',
        '정상 운전이 아닐 때: Tie-in 중 NRV 지연(08-25 · 기동 중), 한 호기 계획정비 중 운전 보일러·터빈 Trip(11-13·11-23)'
      ],
      roles: '[파트장]·[TGO]·[BCO]·[TO]·[현장]은 훈련 보고서의 담당(BCO = 해당 호기 보일러 운전원)'
    },
    groups: [
      { key: 'tube', name: '보일러 튜브 누설' },
      { key: 'other', name: '그 밖의 정지 상황' }
    ],
    plans: [
      {
        id: 'tube-ww', group: 'tube', name: 'Water Wall', title: 'Water Wall Tube Leak (CFB Evaporator)', ref: '6장 6.2.1',
        mode: '즉시 정지', tone: 'now', baseLabel: '보일러 정지(연료 차단 · Tie-out)',
        when: '주증기보다 급수 유량이 10 t/h 넘게 많은 상태가 5분 넘게 이어지고, 최대 급수에도 Drum 수위가 떨어질 때',
        timeNote: '분은 긴급정비 정지 실적 5건의 Cyclone 출구 중간값으로 잡은 예상 — 실제는 각 조건의 온도로 판단',
        steps: [
          {
            pre: true, at: '판단', no: '1', name: '튜브 누설 판단',
            data: [['급수 − 주증기 유량', '10 t/h↑ · 5분↑'], ['Drum 수위', '최대 급수에도 저하'], ['배가스 O₂', '급격히 감소']],
            blocks: [
              item('1) 증상: 연소로·후단 배가스 온도 저하, 증기 발생 감소로 부하 감소, 배가스량 증가로 ID Fan 풍량 증가, 증발기 후단 온도 상승, 배가스 압력 과다로 Fan·Blower 트립', '6장 6.2.1'),
              leakAlso(2),
              note('※ 경미한 누설은 오래 드러나지 않다가 정지 중에야 발견될 수 있음', '6장 6.2')
            ]
          },
          decide('2'),
          {
            min: 0, no: '3', name: '보일러 정지 · Drum 최대 급수',
            data: [['급수 제어', 'MANUAL 전환'], ['Drum 급수', '최대 급수'], ['Fan·Blower', '계속 운전']],
            blocks: [
              item('1) [BCO] 급수 제어 MANUAL → 보일러 감압, 급수 유량을 늘려 Drum에 최대 급수 — 온도 상승·최대 허용 온도 초과 방지, 온도 감시', '6장'),
              item('2) [BCO] 석탄·Bio-SRF 공급 계통(Feeding System)과 FBHE Blower 정지', '6장'),
              item('3) [BCO] Fan·Blower 계속 운전(트립됐으면 I.D·S.A·P.A Fan, Seal Pot Blower 재기동) → 연소로 온도를 가능한 한 빨리 500℃ 미만으로', '6장'),
              tripCheck(4),
              tieOut(5),
              feedLevel(),
              fanRestart(false),
              tubeTemp('수냉벽 상부 409℃ · 하부(Kick-out 아래)·Grate 376℃ — A210-C, 195.7 barg')
            ]
          },
          afterStop('4'),
          below500('5'),
          {
            min: 370, est: true, no: '6', name: '증발기 배수 가능 — Cyclone 출구 전단 300℃ 미만',
            data: [['Cyclone 출구 전단 배가스', '< 300 ℃'], ['예상 (Cyclone 출구 실적)', '6h 307 · 7h 261 ℃']],
            blocks: [
              item('1) 각 증발기 물은 Cyclone 출구 전단 배가스가 300℃ 미만이 된 뒤 배수 — 열응력·과열 손상 줄이기', '6장')
            ]
          },
          {
            min: 860, est: true, no: '7', name: 'Spiess Valve 닫기 · 비상 회 배출 — 연소로 하부 150℃ 미만',
            data: [['연소로 하부 온도', '< 150 ℃'], ['예상 (Cyclone 출구 실적)', '14h 155 · 16h 126 ℃']],
            blocks: [
              item('1) 연소로 하부 150℃ 미만 → Ash Cooler로 가는 Spiess Valve 닫음', '6장'),
              item('2) 이후 회는 비상 회 배출구(Emergency Ash Drain)로 컨테이너에 배출', '6장'),
              note('※ 예상 시점은 Cyclone 출구 기준 — 연소로 하부 온도로 따로 확인')
            ]
          },
          coolEmergency('8')
        ]
      },
      {
        id: 'tube-fbhe-evap', group: 'tube', name: 'FBHE Evaporator', title: 'FBHE Evaporator Tube Leak', ref: '6장 6.2.2',
        mode: '즉시 정지', tone: 'now', baseLabel: '보일러 정지(연료 차단 · Tie-out)',
        when: '해당 FBHE 챔버 온도가 급히 떨어지고, 주증기보다 급수 유량이 10 t/h 넘게 많은 상태가 5분 넘게 이어질 때',
        timeNote: '분은 긴급정비 정지 실적 5건의 Cyclone 출구 중간값으로 잡은 예상 — 실제는 각 조건의 온도로 판단',
        steps: [
          {
            pre: true, at: '판단', no: '1', name: '튜브 누설 판단',
            data: [['FBHE 챔버 온도', '급격히 저하'], ['급수 − 주증기 유량', '10 t/h↑ · 5분↑'], ['Drum 수위', '최대 급수에도 저하']],
            blocks: [
              item('1) 증상: 배가스 압력 과다로 Fan·Blower 트립, 증기 발생 감소로 출력 감소, 연소로·후단 배가스 온도 저하, ID Fan 풍량 증가, 증발기 후단 온도 상승', '6장 6.2.2'),
              leakAlso(2, true)
            ]
          },
          decide('2'),
          {
            min: 0, no: '3', name: '보일러 정지 · Spiess Valve 닫기 · FBHE 유동화',
            data: [['급수 제어', 'MANUAL 전환'], ['급수 유량', '최소 100 · 최대 297 t/h'], ['Spiess Valve', '즉시 닫음'], ['FBHE Blower', '수동 기동']],
            blocks: [
              item('1) [BCO] 급수 제어 MANUAL → 보일러 감압, 급수 유량을 늘려 Drum에 최대 급수', '6장'),
              note('※ 현장 경험: FBHE 증발기는 급수를 최소 100 t/h 이상 공급해야 함', '현장 경험'),
              item('2) [BCO] 석탄·Bio-SRF 공급 계통 정지', '6장'),
              item('3) [BCO] Spiess Valve 즉시 닫음', '6장'),
              item('4) [BCO] FBHE Blower 수동 기동 — 챔버 온도가 150℃보다 높은 동안 모든 수단으로 챔버 안 물질을 유동화 → 튜브 번들 부위 회 굳음(Cementing) 방지', '6장'),
              tripCheck(5),
              tieOut(6),
              feedLevel('(하한 100 t/h — 현장 경험)'),
              fanRestart(true),
              tubeTemp('FBHE 증발기 389℃ — A210-C, 195.7 barg')
            ]
          },
          afterStop('4'),
          {
            at: '누설이 심하면', no: '5', name: 'FBHE Blower 트립 — 챔버 150℃ 미만 · 누설 심함',
            data: [['FBHE 챔버 온도', '< 150 ℃'], ['누설', '심함']],
            blocks: [
              item('1) 누설이 심하고 챔버 온도가 150℃ 미만이면 FBHE Blower 트립 — 연소로로 들어간 물이 순간 증발(Flash)하면 과압으로 압력부 변형 위험', '6장'),
              item('2) 이때 물은 회 배출구(Ash Discharge)로 회와 함께 컨테이너에 배출', '6장')
            ]
          },
          {
            min: 370, est: true, no: '6', name: '증발기 배수 가능 — Cyclone 출구 300℃ 미만',
            data: [['Cyclone 출구 배가스', '< 300 ℃'], ['예상 (Cyclone 출구 실적)', '6h 307 · 7h 261 ℃']],
            blocks: [
              item('1) 증발기 물은 Cyclone 출구 배가스가 300℃ 미만이 된 뒤 배수 — 과도한 열응력 방지', '6장')
            ]
          },
          coolEmergency('7')
        ]
      },
      {
        id: 'tube-conv', group: 'tube', name: 'SH3·Reheater', title: 'SH3·Reheater Tube Leak (Convective Pass)', ref: '6장 6.2.3',
        mode: '표준 정지', tone: 'std', baseLabel: 'Coal Feeder 최소(감발 끝) · Cyclone 출구 800℃',
        when: '튜브 파열 부위에서 뚜렷한 소음 — 심하면 부하 감소, 주증기보다 급수 과다(감온기 Spray 감안)',
        timeNote: STD_TIME,
        steps: [
          {
            pre: true, at: '판단', no: '1', name: '튜브 누설 판단',
            data: [['소음', '튜브 파열 부위'], ['급수 − 주증기 유량', '과다(Spray 감안)']],
            blocks: [
              item('1) 튜브 파열 부위에서 뚜렷한 소음', '6장 6.2.3'),
              item('2) 심한 손상: 부하 감소, 주증기에 비해 급수 과다 — 감온기(Attemperator) Spray 유량을 감안해 판단', '6장 6.2.3'),
              leakAlso(3)
            ]
          },
          decide('2', [item('4) 6장: 장기 정지 표준 절차에 따라 발전소를 정지하고 냉각', '6장 6.2.3')]),
          loadDown('3'),
          {
            min: 0, no: '4', name: 'Coal Feeder 최소 · Tie-out',
            data: [['Cyclone 출구', '800 ℃'], ['Coal Feeder (A~D)', '4 t/h'], ['P.A 압력', '1150 → 1000 mmH₂O']],
            blocks: [
              item('1) Coal Feeder A·B·C·D 최소량 4 t/h 유지, Bed Ash Handling 계속, Bed Temp 800℃ 이상(Spiess Valve Manual)', '정지 지침서 4.3'),
              item('2) 해당 호기 Tie-out 뒤 Bypass 운전 — 다른 호기·터빈은 운전 유지(4.3은 Plant 정지 기준 \'Turbine 정지 후 Bypass\')', '정지 지침서 4.3 · 실적'),
              oneUnit,
              tubeTemp('SH3 573℃(A213-T91) · R/H 1-1 458℃(A210-A1) · R/H 1-2 519℃(A213-T12) · R/H 2 573.2℃(A213-T91) — SH 195.7 · RH 46.6 barg')
            ]
          },
          afterStop('5', 'Tie-out 뒤'),
          ...standardSteps(6)
        ]
      },
      {
        id: 'tube-fbhe-sh', group: 'tube', name: 'FBHE Superheater', title: 'FBHE Superheater (1-2 · 2-1 · 2-2) Tube Leak', ref: '6장 6.2.4',
        mode: '표준 정지', tone: 'std', baseLabel: 'Coal Feeder 최소(감발 끝) · Cyclone 출구 800℃',
        when: 'FBHE 부근에서 뚜렷한 소음 — 부하 감소, 주증기보다 급수 소비량 과다(감온기 Spray 감안)',
        timeNote: STD_TIME,
        steps: [
          {
            pre: true, at: '판단', no: '1', name: '튜브 누설 판단',
            data: [['소음', 'FBHE 부근'], ['급수 − 주증기 유량', '과다(Spray 감안)']],
            blocks: [
              item('1) FBHE 부근에서 뚜렷한 소음', '6장 6.2.4'),
              item('2) 부하 감소, 주증기에 비해 급수 소비량 과다 — 감온기 Spray 유량을 감안해 판단', '6장 6.2.4'),
              leakAlso(3, true)
            ]
          },
          decide('2', [item('4) 6장: 보일러를 정지하고 냉각(장기 정지 절 참조)', '6장 6.2.4')]),
          loadDown('3'),
          {
            min: 0, no: '4', name: 'Spiess Valve 닫기 · FBHE 유동화 · Tie-out',
            data: [['Cyclone 출구', '800 ℃'], ['Spiess Valve', '바로 닫음'], ['FBHE Blower', '운전 · 유동화']],
            blocks: [
              item('1) [BCO] Spiess Valve 닫음', '6장'),
              item('2) [BCO] FBHE Blower 기동 → FBHE 챔버 회를 유동화해 굳는 것(Cementing) 방지, FBHE 회를 연소로로 비움', '6장'),
              item('3) Coal Feeder 최소 유지, Bed Ash Handling 계속', '정지 지침서 4.3'),
              item('4) 해당 호기 Tie-out 뒤 Bypass 운전 — 다른 호기·터빈은 운전 유지', '정지 지침서 4.3 · 실적'),
              oneUnit,
              tubeTemp('FBHE S/H 1-2 441℃ · 2-1 450℃ · 2-2 517℃ — A213-T22, 195.7 barg')
            ]
          },
          afterStop('5', 'Tie-out 뒤'),
          ...standardSteps(6)
        ]
      },
      {
        id: 'tube-eco', group: 'tube', name: 'Economizer', title: 'Economizer Tube Leak', ref: '6장 6.2.5',
        mode: '정지 · 빠른 냉각', tone: 'now', baseLabel: '보일러 정지(연료 차단 · Tie-out)',
        when: '주증기보다 급수 유량이 늘고(감온기 Spray 감안) 증발기 후단 ~ SH3 출구 온도가 오르며 I.D Fan 전력이 늘 때',
        timeNote: '분은 긴급정비 정지 실적 5건의 Cyclone 출구 중간값으로 잡은 예상 — 실제는 각 조건의 온도로 판단',
        steps: [
          {
            pre: true, at: '판단', no: '1', name: '튜브 누설 판단',
            data: [['급수 − 주증기 유량', '증가(Spray 감안)'], ['증발기 후단 ~ SH3 출구', '온도 상승'], ['I.D Fan', '소비 전력 증가']],
            blocks: [
              item('1) 부하 감소, 주증기에 비해 급수 유량 증가 — 감온기 Spray 유량을 감안해 판단', '6장 6.2.5'),
              item('2) 증발기 후단부터 SH3 출구까지 온도 상승, I.D Fan 소비 전력 증가', '6장 6.2.5'),
              leakAlso(3)
            ]
          },
          decide('2'),
          {
            min: 0, no: '3', name: '연료·석회석 차단 · 급수 MANUAL · 감압',
            data: [['급수 제어', 'MANUAL 전환'], ['감압(HP Bypass)', '2 bar/min'], ['Fan·Blower', '계속 운전']],
            blocks: [
              item('1) [BCO] 석탄·Bio-SRF·석회석 공급 계통 차단', '6장'),
              item('2) [BCO] 보일러 급수 제어 MANUAL', '6장'),
              item('3) [BCO] HP Bypass Valve로 보일러 압력을 2 bar/min으로 낮춤', '6장'),
              item('4) [BCO] Fan·Blower 재기동하거나 계속 운전 → 연소로 온도를 가능한 한 빨리 500℃ 미만으로', '6장'),
              tripCheck(5),
              tieOut(6),
              note('※ 6장: 장기 정지 표준 절차에 따라 정지·냉각', '6장 6.2.5'),
              feedLevel('(6장은 MANUAL 전환만)'),
              tubeTemp('ECO 1-1 294℃ · ECO 1-2 318℃ · ECO 2 356℃(A210-A1) · Hanger 376℃(A213-T12) — 195.7 barg')
            ]
          },
          afterStop('4'),
          below500('5'),
          coolEmergency('6')
        ]
      },
      {
        id: 'ash-leak', group: 'other', name: 'Ash Leak', title: 'Ash Leak (Combustor · FBHE · Seal Pot)', ref: '6장 6.3',
        mode: '상당하면 즉시 정지', tone: 'now', baseLabel: '보일러 정지(Emergency Stop)',
        when: '연소로·FBHE·Seal Pot에서 회가 새어 나올 때 — 누출이 상당하면 즉시 정지',
        timeNote: '0분 뒤 냉각·정비 시각은 CURVE 정지 [새 계획] → 비상 정지 계획 \'Ash Leak\' — 누출이 멎은 뒤 강제 냉각',
        steps: [
          {
            pre: true, at: '판단', no: '1', name: '누출 확인 · 접근 통제',
            data: [['누출 위치', '연소로 · FBHE · Seal Pot'], ['누출 양', '상당 → 즉시 정지']],
            blocks: [
              item('1) 누출 위치·양 확인 — 위치에 따라 시정 조치가 다름', '6장 6.3'),
              item('2) 주변 접근 통제 — 고온 회는 각별히 주의', '6장 6.1'),
              note('※ CFB 운전 중에는 점검하려고 Man Door·압력 탭·개구부를 열지 말 것 — 대기압보다 높은 압력이라 고온 가스·회가 분출될 수 있음', '6장 6.1')
            ]
          },
          {
            pre: true, at: '판단', no: '2', name: '보고 · 정지 판단',
            blocks: [
              item('1) [파트장] 설비운영팀장 보고, 기계팀 점검 요청', '훈련'),
              item('2) 회 누출이 상당하면 발전소를 즉시 정지 — DCS Emergency Stop', '6장 6.3 · 정지 지침서 5.1'),
              item('3) 상당하지 않으면 위치에 맞는 시정 조치를 하며 감시', '6장 6.3'),
              note('※ 정지할 보일러가 Lead면 UMC에서 다른 호기로 Lead 변경', '정지 지침서 3.1.2')
            ]
          },
          {
            min: 0, no: '3', name: '즉시 정지 · Fan 정지(음압 유지)',
            data: [['P.A·S.A Fan · Blower', '모두 정지'], ['I.D Fan', '최소 유량 · 음압']],
            blocks: [
              item('1) [BCO] Emergency Stop → 보일러 Trip 확인, I.D Fan Forcing 여부·Lube Oil Pump 기동 확인', '정지 지침서 5.1'),
              tieOut(2),
              item('3) [BCO] P.A·S.A Fan, FBHE·Seal Pot Blower 정지 — I.D Fan만 최소 유량으로 연소로를 음압으로 두어 누출 부위로 회가 밀려 나오지 않게', '정지 지침서 4.2.6 · 6장 6.1'),
              note('※ 6장에 정해진 절차가 없어 정한 것: 유동화 공기가 만드는 양압이 누출 부위로 고온 회를 밀어내므로, Fan으로 식히기보다 누출을 먼저 멈춤')
            ]
          },
          afterStop('4'),
          {
            at: '누출 멎은 뒤', no: '5', name: '강제 냉각 · 정비 준비',
            blocks: [
              item('1) [현장·BCO] 누출 부위에서 회가 더 나오지 않는 것을 확인한 뒤 Fan·Blower 기동 → 강제 냉각 — 누출 부위 감시 계속', '정지 지침서 4.3'),
              item('2) 장기 정지 절차에 따라 냉각 운전', '6장'),
              item('3) 누출 부위 정비는 내부 온도를 확인한 뒤', '6장 6.1'),
              item('4) Combustor 내부 약 50℃ 이하에서 진입 점검', '정지 지침서 4.2.6'),
              note('※ 온도·작업 시각 계획은 CURVE 정지 [새 계획] → 긴급정비 정지 → 비상 정지 계획 \'Ash Leak\'')
            ]
          }
        ]
      },
      {
        id: 'bfp-trip', group: 'other', name: 'BFP All Trip', title: 'BFP All Trip (Feedwater Loss)', ref: '6장 6.4 · 훈련 08-22',
        mode: '보일러·터빈 정지', tone: 'trip', baseLabel: 'BFP All Trip',
        when: '트립된 BFP를 예비 펌프가 60초 안에 넘겨받지 못하고 BFP가 모두 트립(BFP Override Trip)됐을 때',
        timeNote: '1번 뒤는 분 대신 순서 — 훈련(08-22 4파트)의 진행 순서',
        steps: [
          {
            pre: true, at: '1대 트립', no: '1', name: 'BFP 1대 트립 — 예비 펌프 확인',
            data: [['예비 BFP 인수', '60초 이내'], ['인수 실패', 'Runback(최소 부하)']],
            blocks: [
              item('1) 예비 급수 펌프가 늦어도 60초 안에 전체 운전을 넘겨받아야 함', '6장 6.4'),
              item('2) 예비 펌프가 정상 기동하지 않으면 보일러를 Runback 모드(최소 부하)로', '6장 6.4'),
              note('※ Drum 수위가 유지되면 정지하지 않음 — 아래는 BFP가 모두 트립됐을 때')
            ]
          },
          {
            min: 0, no: '2', name: 'BFP All Trip — 공정 증기 차단 · 보조 보일러 기동',
            data: [['알람', 'BFP Override Trip'], ['보일러', 'Run Back']],
            blocks: [
              item('1) [TGO] BFP 3대 Trip 확인 → [TO] BFP 현장 확인', '훈련'),
              item('2) [BCO] 보일러 부하 Run Back 확인', '훈련'),
              item('3) [TGO] Hot Reheat측 MOV Close·Manual 고정, 고압 증기 V/V Close', '훈련'),
              item('4) [파트장] 보조 보일러 즉시 기동, 고압·저압 공정 증기 차단 — [TGO] 보조 보일러 F.D Fan 기동, BNR #A·B 점화', '훈련'),
              item('5) [파트장] 설비운영팀장 보고, 사업개발팀(수요처 증기 차단)·전기제어팀(원인) 연락', '훈련')
            ]
          },
          {
            at: '수위↓ · 온도↑', no: '3', name: '터빈 긴급 정지 · 보일러 Bottle up',
            data: [['Drum 수위', '계속 저하'], ['TBN 주증기 입구', 'Hi 알람 → HiHi 554 ℃']],
            blocks: [
              item('1) Drum 수위가 계속 떨어지고 주증기 온도가 오르면 [TGO] 터빈 Emergency Push Button, [BCO] 보일러 Bottle up', '훈련'),
              item('2) [BCO·현장] Coal·Bio Feeder 정지 확인 — Feeder 온도가 오르면 Manual Slide Gate Close(발화 위험)', '훈련')
            ]
          },
          {
            at: '안정화', no: '4', name: '원인 파악 · 설비 점검',
            blocks: [
              item('1) [TGO] First Out·탈기기 Level 계측기 확인 — 훈련 예: 정상 지시 계측기를 Drain하다 Level LowLow → BFP Override Trip', '훈련'),
              item('2) [TGO] 계측기 점검 전 탈기기 압력 방출·인입 증기 차단', '훈련'),
              item('3) [현장] Coal Wall Screw Feeder 열화(온도), Bed Ash Chute 배출 상태', '훈련'),
              item('4) [현장] Main Steam NRV 닫힘, Main Steam·RH PSV 동작 여부, IP Steam Supply MOV Fault Reset', '훈련')
            ]
          },
          {
            at: '보조 보일러 7 bar', no: '5', name: '보조 보일러로 공정 증기 재공급',
            data: [['보조 보일러 Drum', '7 bar.g']],
            blocks: [
              item('1) Burner 추가 점화, 연료·공기 Manual로 빨리 승압 → 7 bar에서 Main Steam Supply Bypass V/V Open, Main V/V 10 → 20 → 50 → 100%', '훈련'),
              item('2) [파트장] 사업개발팀에 저압 재공급 통보 — 고압은 TBN 약 130 MW에서 공급 가능', '훈련')
            ]
          },
          {
            at: '원인 제거 뒤', no: '6', name: 'BFP 재기동 · Drum 충수',
            blocks: [
              item('1) BFP 기동 전 Drum 급수 LCV Close 확인 → BFP Forcing 후 재기동 → LCV 천천히 Open', '훈련'),
              item('2) [현장] Drum 급수 라인 Water Hammering 확인', '훈련')
            ]
          },
          {
            at: '충수 뒤', no: '7', name: '보일러 · 터빈 재기동',
            data: [['Hot Start HP · IP', '110 · 9~10 bar.g'], ['입구 온도', '480~540 ℃'], ['증기 유량', '110~130 t/h']],
            blocks: [
              item('1) 보일러는 한 시간 간격으로 재기동(1호기 → 2호기) — 기동 방식은 [기동 조건] 탭', '훈련'),
              item('2) 2호기 IP 15 bar.g(Tie-in 전 Bypass 운전)에서 보조 보일러 → 2호기 Hot Reheat측으로 공정 증기 전환 — MOV 5 → 10 → 20% 천천히', '훈련')
            ]
          }
        ]
      },
      {
        id: 'blackout', group: 'other', name: 'Black Out', title: 'Station Black Out', ref: '6장 6.5 · 훈련 07-21·09-22·09-24·10-24',
        mode: '자동 트립', tone: 'trip', baseLabel: 'Black Out 발생',
        when: '전 출력 운전 중 소내 정전 — 보일러·터빈 트립, 연소용 공기·급수 즉시 중단(ICMS는 UPS로 계속 동작)',
        timeNote: '분 = 07-21 3파트 훈련 진행 시각(Black Out 20:02 = 0분) — 목표로 참고',
        steps: [
          {
            min: 0, no: '1', name: 'Black Out — 트립 확인 · 전파',
            blocks: [
              item('1) 보일러 트립 — 연소용 공기·급수 즉시 중단, 계기·구동기는 UPS로 ICMS 계속 동작', '6장 6.5'),
              item('2) [파트장] 전체 방송·단톡방 전파, 유관 팀장 CCR 집결', '훈련'),
              note('※ 로내 회·내화재·Cyclone 라이닝에 저장된 열이 증발기로 계속 나와 Drum 물이 흡수 → 증기 발생(플라이휠 효과)', '6장 6.5')
            ]
          },
          {
            min: 2, est: true, no: '2', name: '비상 전원 확인',
            data: [['EDG', '자동 기동'], ['HSBT 22.9 kV', '자동 절체']],
            blocks: [
              item('1) [TGO] EDG 자동 기동 확인(실패하면 수동 기동), HSBT 22.9 kV 자동 절체 확인', '훈련'),
              item('2) [파트장] 설비운영팀장 보고 — 비상발전기 운전 중, 보조 보일러 긴급 기동', '훈련')
            ]
          },
          {
            min: 6, est: true, no: '3', name: '보조 보일러 기동 · 연료 계통 화재 방지',
            blocks: [
              item('1) [BCO2] 보조 보일러 #4 기동 — Air Comp 기동 확인 뒤 I.A Tie Valve Close·Air Dryer 기동, F.D Fan, BNR #A·B 점화', '훈련'),
              item('2) [BCO1·현장] 주 보일러 Coal·Bio Manual Slide Gate Close, 유기성 고형연료 투입 정지 확인 뒤 Slide Gate Close — 손이 모자라면 효율 파트 지원', '훈련'),
              item('3) [BCO2·현장] Demi WTR Pump #C 기동, PCV 전단 Manual V/V 50%(Air Fail로 PCV Full Open)', '훈련')
            ]
          },
          {
            min: 13, est: true, no: '4', name: 'Essential 전원 · 터빈 윤활유',
            blocks: [
              item('1) [TGO] TBN MCC·Common MCC-1&2·HVAC·Lighting Panel 가압', '훈련'),
              item('2) [TGO·TO] TBN Oil Mist Fan #A, DC → AC Lube Oil Pump 교체, Speed 30% 이하 Jacking Oil Pump #A, Turning Gear 기동', '훈련')
            ]
          },
          {
            min: 16, est: true, no: '5', name: '공정 증기 차단 · 유관 부서 연락',
            blocks: [
              item('1) [TGO] 고압·저압 공정 증기 공급 불가 → MOV 차단', '훈련'),
              item('2) [파트장] 사업개발팀장(수요처 SMS 안내), 전기제어팀장(원인·복구), 기계팀장(인력 지원), 환경팀장(수처리·SWAS, 보조 보일러 기동·주 보일러 정지 Cleansys 등록)', '훈련')
            ]
          },
          {
            min: 18, est: true, no: '6', name: 'ID Fan 윤활유 · Air Fail 밸브',
            blocks: [
              item('1) [BCO1] 1·2호기 ID Fan Lube Oil Pump #B 기동', '훈련'),
              item('2) [TGO·TO] Air Fail로 열린 Condenser Make Up LCV 전단 Manual V/V Close — Condenser Level 유지', '훈련'),
              note('※ UPS 연결: Drum 수위계 · PORV(안전밸브 동작 방지) · ID Fan 모터 윤활유 펌프 · 솔레노이드 밸브 · ICMS · BFP 윤활유 펌프 · Burner Local Panel · Weighing System · 가스 누설 감지기', '6장 6.5'),
              note('※ EPS 연결: Drum Blow-down Valve(블로다운 정지) · ID Fan 윤활유 펌프 · PA·SA Fan Outlet Damper · LPCO2 냉동기 패널', '6장 6.5')
            ]
          },
          {
            min: 28, est: true, no: '7', name: '주 보일러 점검',
            blocks: [
              item('1) [현장] Coal Wall Screw Feeder 열화, FBHE·Combustor 열화 위험부, Coal·Bio 화재 위험부, Drum 하부 과열', '훈련')
            ]
          },
          {
            min: 33, est: true, no: '8', name: '저압 공정 증기 재공급 — 보조 보일러 7 bar.g',
            data: [['보조 보일러 Drum', '7.0 bar.g']],
            blocks: [
              item('1) BNR #C·D 추가 점화, Ammonia Pump 기동 → 승압', '훈련'),
              item('2) 7.0 bar.g에서 To LP Process Supply Bypass MOV 천천히 → 동압 뒤 Main MOV Open → 사업개발팀 통보', '훈련')
            ]
          },
          {
            min: 38, est: true, no: '9', name: '고압 공정 증기 재공급 — 32 bar.g',
            data: [['보조 보일러 Drum', '32.0 bar.g'], ['수요처', '고압 34 · 저압 8 barg']],
            blocks: [
              item('1) 32.0 bar.g에서 HP Process Supply Bypass MOV → Main MOV Open → 사업개발팀 통보', '훈련')
            ]
          },
          {
            at: '복전 뒤', no: '10', name: '154 kV 복전 · BOP 재기동',
            blocks: [
              item('1) 원인 복구 뒤 154 kV 재가압 — 전기제어팀 입회, 복전 절차', '훈련'),
              item('2) ACWP #A → MCWP #A → CCWP #A(CCW Supply HDR TCV Manual 약 25%)·Plant·Turbo Air Comp → Air Fail 조작 밸브 원복 → MCWP #B → Cooling Tower → Wall Screw Feeder → COP #A → BFP #A(Drum LCV Close 확인)', '훈련'),
              item('3) [TGO·TO] TBN Protection Panel Reset — 86 Lock Out Relay·AVR Panel', '훈련')
            ]
          },
          {
            at: '재기동', no: '11', name: 'Drum 충수 · 재기동',
            blocks: [
              item('1) Drum 충수 — 배관이 과열됐을 수 있어 Water Hammering 확인', '훈련'),
              item('2) Draft 기동(ID Fan → Seal Pot Blower → FBHE Blower → SA Fan → PA Fan) → 기동 절차대로 재기동, 2호기는 2시간 뒤 — 기동 방식은 [기동 조건] 탭', '훈련'),
              note('※ 유동화를 시작하면 바닥 회에 저장된 열이 바로 증발기 벽으로 나옴', '6장 6.5')
            ]
          }
        ]
      },
      {
        id: 'tbn-trip', group: 'other', name: 'TBN Trip', title: 'TBN · Generator Trip', ref: 'TBN Trip 지침서 · 훈련 07-28·07-30·08-31·10-29',
        mode: '터빈 트립', tone: 'tbn', baseLabel: 'TBN Trip',
        when: 'TCMS 통신 에러 · Control Oil Pressure LL · HPT Vibration HH 등으로 터빈 트립 — 보일러는 Runback, HP·LP Bypass로 운전 유지',
        timeNote: '1번 뒤는 분 대신 순서 — TBN Trip 지침서 3.1~3.6과 훈련 순서',
        steps: [
          {
            min: 0, no: '1', name: '트립 확인 · 보고',
            blocks: [
              item('1) [TGO] First Out 알람으로 원인 파악, Generator GCB·보호장치 상태, GCB Open·FBT 자동 절체 확인', 'TBN Trip 지침서 3.1~3.3'),
              item('2) [파트장] 전력거래소 사고 상황 보고, 설비운영팀장 보고', 'TBN Trip 지침서 3.1 · 훈련'),
              item('3) [TO] TBN 현장 — 감속·이상 유무', '훈련'),
              note('※ 순간 트립으로 Governor Valve가 닫히면 주증기 압력 상승 → Safety Valve Popping, Drum 압력 급상승·수위 Hunting 대비', 'TBN Trip 지침서 3.2')
            ]
          },
          {
            at: '즉시', no: '2', name: '공정 증기 HRH 전환 · Bypass 확인',
            data: [['공정 증기', 'HRH Steam Train #1'], ['LP By-Pass 압력', '32 barg']],
            blocks: [
              item('1) [TGO] 공정 증기 Ext. #3 → Hot Reheat Steam Train #1 전환', '훈련'),
              item('2) [BCO] 고압 공정 증기 위해 LP By-Pass 압력 32 barg 유지', '훈련'),
              item('3) [BCO] 각 보일러 HP·LP By-Pass Quick Open·Run Back 확인, Drum 수위 — 가수위로 급수가 불안정하면 LCV Manual', 'TBN Trip 지침서 3.3·3.4 · 훈련')
            ]
          },
          {
            at: '안정화', no: '3', name: 'Runback 안정 · 연료 · 환경',
            data: [['Run Back (훈련)', '47 → 35 %']],
            blocks: [
              item('1) [BCO] Bio·유기성 고형연료 투입 중단 — 유기성 고형연료 설비 Purge 후 정지, Bio Manual V/V Close', 'TBN Trip 지침서 3.3 · 훈련'),
              item('2) [BCO] 연소실 Coal·Air Balance 주시, 부하를 상황에 맞게 낮춤', 'TBN Trip 지침서 3.3'),
              item('3) [BCO] 환경 설비(SCR·SDA) 안정화 — Limestone·Ammonia 투입 증가, Air 증가로 Bed Temp 상승 방지(Run Back 뒤 Air Flow 급감으로 SOx 초과 사례)', 'TBN Trip 지침서 3.3 · 훈련 08-31'),
              item('4) [현장] Coal Wall Screw Feeder·FBHE Chamber·Seal Pot 열화, Bio Chute 온도가 오르면 Manual Slide Gate Close, 주증기·재열 PSV 동작 여부', 'TBN Trip 지침서 3.3 · 훈련')
            ]
          },
          {
            at: '터빈 정지 확인', no: '4', name: '터빈 정지 계통 · 복수 계통',
            blocks: [
              item('1) [TO] Speed 30%에서 Jacking Oil Pump·Turning Gear 동작, Lube Oil System 이상 유무', 'TBN Trip 지침서 3.3·3.4 · 훈련'),
              item('2) [TGO] Seal Steam(CRH) 유지, TBN Drain Line Open, 추기 단절로 Heater·Deaerator 공급 차단·Aux Steam 자동 전환 확인 — Deaerator Pegging은 LP Process Header', 'TBN Trip 지침서 3.3·3.4 · 훈련'),
              item('3) [TGO] Condenser Vacuum Pump로 진공 유지, BOP 안정 운전', 'TBN Trip 지침서 3.5')
            ]
          },
          {
            at: '원인 제거', no: '5', name: '원인 제거 · 재기동 준비',
            blocks: [
              item('1) 전기제어·기계팀 점검으로 장애 요인 제거', 'TBN Trip 지침서 3.6 · 훈련'),
              item('2) [파트장] 사업개발팀에 재기동 Tie-in 때 고압 증기 약 2시간 중단 사전 통보', '훈련'),
              item('3) 1호기 = TBN Rolling 준비(주증기 110 barg·510℃, 재열 11 barg·510℃), 2호기 = 공정 증기(IP 34 barg)', '훈련'),
              item('4) [TGO·TO] AVR Panel·86 Lock-Out Relay Reset, ECMS Excitation TR VCB Close, TCMS TBN Reset', 'TBN Trip 지침서 3.6')
            ]
          },
          {
            at: '재기동', no: '6', name: 'TBN Hot Start · 정상화',
            data: [['Hot Start HP · IP', '110 · 9~10 bar.g'], ['입구 온도', '480~540 ℃'], ['증기 유량', '110~130 t/h']],
            blocks: [
              item('1) FSNL → 병입 → 20 MW → Internal 40 MW → TBN Follow → 2호기 Tie-in → Load Up', '훈련'),
              item('2) 100 MW Heater Service·Pegging 전환 → 150 MW LP 공정 증기 Ext. #3 전환 → IP 32 barg(약 160 MW) 고압 공정 증기 → 165~170 MW CC Mode', '훈련')
            ]
          }
        ]
      }
    ]
  });
})(typeof globalThis === 'object' ? globalThis : this);
