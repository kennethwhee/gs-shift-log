/* STARTUP_UPSETS_V1: 효율팀 > 기동/정지 > 절차서 > '비정상 운전' 탭 내용
   원본: 운전 매뉴얼 6장 운전 이상(Operation Upsets) 한국어 번역 — 6장_운전_이상_Operation_Upsets_번역.pdf(번역 2026-12-18, 4쪽)
   글자는 번역본 그대로(쪽·줄 폭 때문에 나뉜 문장만 이음). 설비·밸브 이름은 번역본처럼 영문.
   sections: 6.1 ~ 6.5. 튜브 손상(6.2.x)은 symptoms(증상) · actions(조치 사항), 나머지는 body(글·목록). */
(function (root) {
  'use strict';
  const freeze = value => {
    if (value && typeof value === 'object') { Object.values(value).forEach(freeze); Object.freeze(value); }
    return value;
  };
  const LONG_SHUTDOWN = "'장기 정지(Shut-Down for a longer Period)'";
  root.GSStartupUpsetData = freeze({
    source: {
      file: '6장_운전_이상_Operation_Upsets_번역.pdf',
      title: '6. 운전 이상',
      en: 'Operation Upsets',
      scope: '원문 6.1 ~ 6.5 (소내 정전 대비 사항 포함)',
      translated: '2026-12-18',
      note: '설비·밸브 이름은 현장 절차서 표기대로 영문 유지'
    },
    sections: [
      {
        no: '6.1', title: '일반 사항', en: 'General',
        body: [
          { k: 'p', t: '발전소 운전원의 주요 임무는 다음과 같이 요약할 수 있다.' },
          { k: 'ul', items: ['운전 이상의 조기 발견', '운전 이상 부위의 파악 및 국한', '2차 손상을 막기 위한 필요한 조치', '문제의 원인을 없애기 위한 시정 조치'] },
          { k: 'p', t: '발전소 또는 개별 설비를 제때 정지하면, 트립되어 손상이 생긴 뒤보다 정지 기간이 항상 짧다.' },
          { k: 'p', t: '운전 이상 시 운전원이 현재 운전 상태를 명확히 파악하지 못한 경우에는 어떠한 위험도 감수하지 말고 발전소를 트립시켜야 한다.' },
          { k: 'p', t: 'CFB 운전 중에는 점검을 위해 맨도어(Man Door), 압력 탭(Pressure Tap) 또는 그 밖의 개구부를 열지 말 것. 설비는 대기압보다 높은 압력으로 운전되므로 고온 가스나 회(Ash)가 분출될 수 있다.' },
          { k: 'p', t: '고온의 회를 다룰 때는 각별히 주의해야 한다.' },
          { k: 'p', t: '개별 설비가 고장 나면 보통 예비 설비가 기동되어 운전에 들어가거나 부하가 감소한다. 자동 제어 계통이 고장 나면 수동 조작이 필요하다.' },
          { k: 'p', t: '이하에서는 설치된 각종 경보를 설명하고, 튜브 파열 및 회 누출 시 취해야 할 조치를 안내한다.' }
        ]
      },
      {
        no: '6.2', title: '수/증기 계통의 튜브 손상', en: 'Tube Damage in the Water/Steam System', group: true,
        body: [
          { k: 'p', t: '대량의 급수 또는 증기 누설이 발생해 아래에 기술한 현상이 관찰되지 않는 한, 튜브 손상은 발견하기 쉽지 않다는 점에 유의해야 한다. 경미한 튜브 손상은 오랫동안 발견되지 않다가 발전소 정지 중에야 드러날 수 있다.' },
          { k: 'p', t: '아래의 시정 조치는 튜브 손상의 정도와 관계없이 일반적으로 적용된다.' }
        ]
      },
      {
        no: '6.2.1', title: 'CFB 증발기 수냉벽 튜브 손상', en: 'Tube Damage in the CFB Evaporator Water Walls',
        symptoms: {
          head: '튜브 누설 시 보통 다음과 같은 증상이 나타난다.',
          items: [
            '증발기 손상으로 주증기 유량에 비해 보일러 급수 유량이 과다해진다. 주증기와 보일러 급수의 질량유량 차이 10 t/h가 5분 넘게 기록되면 튜브 손상으로 볼 수 있다.',
            'CFB 연소로(Combustor) 및 후단 배가스 경로의 온도 저하',
            '증기 발생량 감소에 따른 부하 감소',
            '보일러 급수를 최대로 공급하는데도 Drum 수위 저하',
            '배가스량 증가로 인한 ID Fan 풍량 증가',
            '증발기 후단 온도 상승',
            '배가스 압력 과다로 인한 Fan·Blower 트립',
            '배가스 중 산소 농도의 급격한 감소'
          ]
        },
        actions: [
          '보일러 급수 제어를 MANUAL로 전환하고 보일러를 감압하며, 온도 상승과 최대 허용 온도 초과를 막기 위해 급수 유량을 늘린다. 온도를 감시하고, Drum에 최대 급수량을 공급한다.',
          '석탄 및/또는 Bio-SRF 공급 계통(Feeding System)과 FBHE Blower를 정지한다.',
          'Fan·Blower를 재기동하거나 계속 운전하여 연소로 온도를 가능한 한 빨리 500°C 미만으로 낮춘다.',
          '연소로 하부 온도가 150°C 미만으로 떨어지면 Ash Cooler로 가는 Spiess Valve를 닫는다. 이후 회는 비상 회 배출구(Emergency Ash Drain)를 통해 컨테이너로 배출한다.',
          `${LONG_SHUTDOWN} 절에 따라 정지 운전을 계속한 뒤 냉각 운전을 한다. 보일러 보호 연동(Boiler Protection)으로 보일러가 트립된 경우, 가능하면 Fan·Blower(I.D. Fan, S.A. Fan, P.A. Fan, Seal Pot Blower)를 다시 기동한다.`,
          '각 증발기의 물을 배수하기 전에 Cyclone 출구 전단의 배가스 온도가 300°C 미만이어야 한다(열응력과 과열로 인한 손상을 줄이기 위함).'
        ]
      },
      {
        no: '6.2.2', title: 'FBHE 증발기 튜브 손상', en: 'Tube Damage in the FBHE Evaporator',
        symptoms: {
          head: '튜브 누설 시 보통 다음과 같은 증상이 나타난다.',
          items: [
            '해당 FBHE 챔버의 급격한 온도 저하',
            '증발기 손상으로 주증기 유량에 비해 보일러 급수 유량이 과다해진다. 주증기와 보일러 급수의 질량유량 차이 10 t/h가 5분 넘게 기록되면 튜브 손상으로 볼 수 있다.',
            '배가스 압력 과다로 인한 Fan·Blower 트립',
            '증기 발생량 감소에 따른 출력 감소',
            'CFB 연소로 및 후단 배가스 경로의 온도 저하',
            '배가스량 증가로 인한 ID Fan 풍량 증가',
            '증발기 후단 온도 상승',
            '보일러 급수를 최대로 공급하는데도 Drum 수위 저하'
          ]
        },
        actions: [
          '보일러 급수 제어를 MANUAL로 전환하고 보일러를 감압하며, 온도 상승과 최대 허용 온도 초과를 막기 위해 급수 유량을 늘린다. Drum에 최대 급수량을 공급한다.',
          '석탄 및/또는 Bio-SRF 공급 계통을 정지한다.',
          'Spiess Valve를 즉시 닫는다.',
          'FBHE Blower를 수동으로 기동하고, 챔버 온도가 150°C보다 높은 동안에는 모든 수단을 써서 FBHE 챔버 안의 물질이 유동화된 상태를 유지하도록 한다. 이렇게 하면 FBHE 튜브 번들 부위에서 회가 굳는 것(Cementing)을 막을 수 있다.',
          '튜브 누설이 심하고 챔버 온도가 150°C 미만이면 FBHE Blower를 트립시켜야 한다. 연소로로 들어간 물이 순간 증발(Flash Evaporation)하면 계통에 심한 과압이 생겨 압력부가 변형될 위험이 있기 때문이다. 이 경우 물은 회 배출구(Ash Discharge)를 통해 회와 함께 컨테이너로 배출한다.',
          `${LONG_SHUTDOWN} 절에 따라 정지 운전을 계속한 뒤 냉각 운전을 한다.`,
          '증발기의 물을 배수하기 전에 Cyclone 출구 배가스 온도가 300°C 미만이어야 한다(과도한 열응력 방지).'
        ]
      },
      {
        no: '6.2.3', title: '과열기 3 및 재열기(대류부) 튜브 손상', en: 'Tube Damage in Superheater 3 and in Reheaters (Convective Pass)',
        symptoms: {
          head: '',
          items: [
            '튜브 파열 부위에서 뚜렷한 소음이 난다.',
            '심한 튜브 손상: 부하 감소, 주증기 유량에 비해 보일러 급수 유량 과다(감온기(Attemperator) Spray 유량을 감안하여 판단)'
          ]
        },
        actions: [
          `${LONG_SHUTDOWN} 절의 표준 절차에 따라 발전소를 정지하고 냉각한다.`
        ]
      },
      {
        no: '6.2.4', title: 'FBHE 과열기 1-2, 2-1, 2-2 튜브 손상', en: 'Tube Damage in the FBHE Superheaters 1-2, 2-1 and 2-2',
        symptoms: {
          head: '',
          items: [
            'FBHE 부근에서 뚜렷한 소음이 난다.',
            '부하 감소, 주증기 유량에 비해 보일러 급수 소비량 과다(감온기 Spray 유량을 감안하여 판단)'
          ]
        },
        actions: [
          `보일러를 정지하고 냉각한다(${LONG_SHUTDOWN} 절 참조).`,
          'Spiess Valve를 닫는다.',
          'FBHE Blower를 기동해 FBHE 챔버 안의 회를 유동화하여 굳는 것(Cementing)을 막는다. FBHE의 회를 연소로로 비우도록 한다.'
        ]
      },
      {
        no: '6.2.5', title: '절탄기 튜브 손상', en: 'Tube Damage in Economizer',
        symptoms: {
          head: '',
          items: [
            '부하 감소, 주증기 유량에 비해 보일러 급수 유량 증가(감온기 Spray 유량을 감안하여 판단)',
            '증발기 후단부터 SH3 출구까지 온도 상승',
            'I.D. Fan 소비 전력 증가'
          ]
        },
        actions: [
          `${LONG_SHUTDOWN} 절의 표준 절차에 따라 발전소를 정지하고 냉각한다.`,
          '석탄, Bio-SRF, 석회석 공급 계통을 차단한다.',
          'Fan·Blower를 재기동하거나 계속 운전하여 연소로 온도를 가능한 한 빨리 500°C 미만으로 낮춘다.',
          'HP Bypass Valve로 보일러 압력을 낮춘다(2 bar/min).',
          '보일러 급수 제어를 MANUAL로 전환한다.'
        ]
      },
      {
        no: '6.3', title: 'CFB 연소로, 유동층 열교환기(FBHE), Seal Pot의 회 누출', en: 'Ash Leakages on the CFB Combustor, Fluidized Bed Heat Exchangers and Seal Pots',
        body: [
          { k: 'p', t: '누출 위치에 따라 서로 다른 시정 조치를 취할 수 있다. 회 누출이 상당하면 발전소를 즉시 정지해야 한다.' }
        ]
      },
      {
        no: '6.4', title: '보일러 급수 펌프 고장', en: 'Failure of Boiler Feedwater Pump',
        body: [
          { k: 'p', t: '보일러 급수 펌프가 트립되면 예비 급수 펌프가 늦어도 60초 안에 전체 운전을 넘겨받아야 한다.' },
          { k: 'p', t: '예비 펌프가 정상적으로 기동되지 않으면 보일러를 Runback 모드(최소 부하)로 전환해야 한다.' }
        ]
      },
      {
        no: '6.5', title: '소내 정전', en: 'Station Blackout',
        body: [
          { k: 'p', t: '소내 정전(Station Black Out)이 발생하면 보일러가 트립되고, 연소용 공기와 보일러 급수 공급이 즉시 중단된다. 관련 제어 계기와 구동기(Actuator)는 모두 UPS 계통에 연결되어 있어, 소내 정전 중에도 ICMS는 계속 동작한다.' },
          { k: 'p', t: '로내 회(Ash Inventory), 연소로 하부 내화재, Cyclone의 벽돌 라이닝(Brick Lining)에 저장된 열(원문 latent heat)은 다음과 같은 여러 경로로 연소로 증발기 전열면에 계속 방출된다.' },
          { k: 'ul', items: [
            '연소로 하부 내화 라이닝에서, 내화재로 덮인 증발기 Membrane Wall로의 직접 열전달',
            '연소로 바닥으로 떨어진 로내 회 표면에서 연소로 상부 증발기 벽으로의 열복사',
            'Cyclone 벽돌 라이닝에서 입구 개구부를 거쳐 연소로 증발기 수냉벽으로 되돌아오는 열복사',
            '위 열복사에 더해지는, 증발기 벽으로의 자연대류',
            '정지 후 연소로 바닥에 떨어진 회는 가라앉아 쌓인 뒤 스스로 단열층 역할을 하기 시작한다. 나중에 보일러를 재기동할 때, 유동화를 시작하면 연소로 바닥 회에 저장되어 있던 베드의 열이 즉시 연소로 증발기 벽으로 방출된다는 점을 알아 두어야 한다.'
          ] },
          { k: 'p', t: '소내 정전 시 로내 회에 저장된 열은 Drum 안의 물이 흡수할 수 있다. 그 결과, 플라이휠 효과(Fly Wheel Effect)에 의해 저장된 열로 증기가 발생한다.' },
          { k: 'h', t: '소내 정전 대비 사항', en: 'Provisions for Station Blackout' },
          { k: 'p', t: '소내 정전 중에도 보일러와 구성 설비를 적절히 운전·보호할 수 있도록 다음과 같이 구성되어 있다.' },
          { k: 'lists', lists: [
            { head: 'UPS(무정전 전원) 연결', items: [
              'Drum 수위를 끊김 없이 지시하기 위한 수위계',
              '동력 구동 릴리프 밸브(Power Operated Relief Valve): 터빈 입구 Steam Stop Valve가 닫힌 뒤 압력과 압력 상승을 제어하여 안전밸브가 작동하지 않도록 운전한다.',
              '슬리브 베어링이 무급유 상태로 운전되지 않도록 하는 ID Fan 모터 윤활유 펌프',
              '모든 솔레노이드 밸브',
              'ICMS',
              'BFP 윤활유 펌프',
              '버너 현장 제어반(Burner Local Panel)',
              '계량 시스템(Weighing System)',
              '가스 누설 감지기'
            ] },
            { head: 'EPS(비상 전원) 연결', items: [
              'Drum 블로다운을 멈추기 위한 Blow-down Valve',
              'ID Fan 윤활유 펌프',
              'PA Fan Outlet Damper',
              'SA Fan Outlet Damper',
              'LPCO2 냉동기 패널(Refrigerator Panel)'
            ] },
            { head: '계기용 공기(Instrument Air) 연결 (1회 소비분)', items: [
              'Plant Maintenance(발전소 정비)'
            ] }
          ] }
        ]
      }
    ],
    notes: [
      "원문의 'life steam'은 'live steam'의 오기로 보고 '주증기'로 옮김.",
      "'latent heat'는 말 그대로는 '잠열'이지만, 문맥상 로내 회·내화재·라이닝에 저장된 열을 뜻하므로 '저장된 열'로 옮김.",
      '원문 오기는 바로잡아 옮김: FHBE → FBHE, pressure tabs → pressure taps, Weighting System → Weighing System, Consumation → Consumption.',
      "'장기 정지(Shut-Down for a longer Period)'는 같은 매뉴얼의 정지 절차 절을 가리킴.",
      "6.2.2의 'Corrective Measures'는 원문에서 글머리표 항목으로 들어가 있으나, 다른 절과 같이 소제목으로 정리함."
    ]
  });
})(typeof globalThis === 'object' ? globalThis : this);
