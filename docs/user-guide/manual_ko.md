# AUTRIX 한글 사용 설명서

분말 XRD 상 동정과 Rietveld 정밀화를 자동으로 처리하는 데스크톱 프로그램 (Automated Rietveld & Identification for XRD)

> 기준 버전: AUTRIX Desktop 1.3.30. 저장소 [youngboong/DARA-Desktop](https://github.com/youngboong/DARA-Desktop).
> 화면 문구는 앱의 영어 표기를 그대로 적는다. 예: Submit, Results, High confidence.

| 장 | 내용 |
| --- | --- |
| 01 시작하기 | AUTRIX 소개, 설치형 앱(AUTRIX-Setup) 설치, 오프라인 라이브러리, START.cmd, MP 키 입력 창, 종료 |
| 02 분석 제출 | 필수 순서(패턴 → 모드 → 원소/화학식 → 장비/파장 → 실행), 주기율표, 검색-매칭, 선택 설정 |
| 03 결과 확인 | 결과 목록, 종합 판정, 상별 판정, 미설명 피크, 피팅 목록과 채택 |
| 04 보고서와 내보내기 | Download 메뉴, Interactive Figure 편집, 보고서(PDF + Word, HTML), CSV, 외부 프로그램용 파일 |
| 05 결과 해석 시 주의 | 상대 wt%, 불확도, 계산 구조, 질량 균형 해석 |
| 06 결과 다듬기 | 피팅 창과 그래프 조작, 빠른 재정밀화와 버전, 상 추가/제거(불순물 원소), 구조 정밀화, 두 피팅 비교 |
| 07 특수 기능 | Known-phase refinement 세부 규칙, 상 구성 재사용, 여러 파일과 시리즈 분석 |
| 08 실전 워크플로우 | 상황별 앱 사용 순서(초기 준비, 단일 시료 동정과 정밀화, 불순물 보정, 시리즈 추세, 그림과 보고서) |
| 09 문제 해결 | 실패 작업 재시도, 자주 겪는 상황과 대처 |
| 10 부록 | 오프라인 구조 라이브러리, 원클릭 업데이트(Update app), MP 키, 장비 프로파일, CLI(xrd), 폴더 |

> 주요 화면 그림은 1.3.23 최신 UI 기준이며, 일부 세부 기능 설명(빨간 번호 상자 표시)에는 동일 구조의 기준 화면을 사용한다. 그림 속 시료 이름과 수치는 조작 설명용 예시이므로 검증된 분석 결과로 인용하면 안 된다.

## 01 시작하기

AUTRIX는 분말 X선 회절(XRD) 패턴에서 결정상 후보를 자동으로 찾고(검색-매칭) BGMN 엔진으로 Rietveld 정밀화까지 마치는 데스크톱 프로그램이다. Ceder 그룹이 공개한 DARA 원본(Chemistry of Materials, 2026)을 기반으로 설치, 입력 형식, 결과 검토, 보고서, 자율실험 CLI 기능을 확장했다. 자동 결과는 판정 근거와 함께 나오므로 어디를 검토할지 좁힐 수 있다. 결과를 확정하는 일은 사용자 몫이다.

- 패턴 한 개나 여러 개(배치, 시리즈)를 올려 검색-매칭으로 상 후보를 몇 초 만에 보거나 Rietveld 분석으로 상 동정과 정량을 한 번에 끝낸다.
- Rietveld 결과마다 종합 판정(High confidence / Check recommended / Expert review recommended)과 상별 판정이 붙는다.
- 설명되지 않은 피크는 분류해 두고 미량상 후보도 제시한다.
- 완료된 작업에서 상을 더하거나 빼면 바로 다시 정밀화하고 결과는 버전으로 쌓인다.
- 논문형 영문 보고서(PDF, Word, HTML), 대화형 편집을 지원하는 그림(PNG, SVG, PDF), CSV 표, Profex, TOPAS, GSAS-II, HighScore용 파일을 내보낸다.
- 1.3.23부터 PC의 CPU 코어 수와 실시간 부하, 여유 메모리에 맞춰 병렬 정밀화와 검색-매칭 속도를 자동으로 조절한다(별도 Ray 클러스터 기동 없이 동작).

상단 메뉴는 Submit, Results, Series, Settings(Materials Project API key…, Structure library…, Update app)이고 주소는 http://localhost:8898이다. Peaks 탭의 크기/변형률 및 단위 격자 보기, RIR 표, Le Bail 피팅, 구조 정밀화, 장비 FWHM 곡선 등 전문 분석 기능은 별도 스위치 없이 각 화면에서 바로 쓸 수 있다.

### 준비물

| 구분 / 항목 | 내용 |
| --- | --- |
| 필수 / Windows PC | Windows 10/11 64비트에 여유 공간이 약 3 GB 있어야 한다. 폴더는 OneDrive 동기화 폴더 밖의 짧은 경로(예: C:\DARA)에 둔다. |
| 필수 / 인터넷(첫 실행) | uv, Python 3.12, 패키지, BGMN을 내려받는다(약 1 GB). 설치가 끝나면 오프라인에서도 돌아가지만 COD/MP 구조 검색에는 인터넷이 있어야 한다. |
| 필수 / 측정 패턴 | .xrdml을 권장하며 지원 형식은 2장에서 다룬다. |
| 필수 / 시료 정보 | 포함 원소, 전구체나 예상 화학식, 측정 파장. Reaction check를 쓰려면 열처리 온도와 분위기도 필요하다. |
| 선택 / MP API 키 | Materials Project 계산 구조를 후보로 쓰려면 있어야 한다. 키가 없어도 COD만으로 분석할 수 있다. 받는 방법은 10장을 참고한다. |
| 선택 / 장비 프로파일 | 기본 목록에 실제 장비/광학계와 맞는 항목이 없을 때만 등록한다(10장). |
| 선택 / 참조 CIF | DB에 없는 상이나 연구실에서 검증한 구조를 추가할 때 넣는다. |

Python, Git, Anaconda를 미리 설치할 필요는 없다. 필요한 도구는 START.cmd가 DARA 폴더 안에 알아서 설치한다.

### 설치형 앱(DARA-Setup-1.3.23.exe) 설치 및 실행 (권장)

GitHub Releases에서 DARA-Setup-1.3.23.exe를 내려받아 실행한다. 관리자 권한 없이 사용자 폴더(%LOCALAPPDATA%\Programs\DARA)에 설치된다.

1. Structure library 단계: Elements & oxides (starter) 팩(97개 원소 COD 1,310개 구조, 약 19.8 MB, MP 키 불필요)이 기본 체크되어 있다. 전체 추천 라이브러리가 필요하면 추가로 선택한다.
2. Select Additional Tasks 단계: Add the 'xrd' command-line shortcut to PATH가 기본 체크되어 있어 새 터미널에서 xrd 명령어를 바로 쓸 수 있다(CLI 안내는 cli-manual-ko.pdf 참고).
3. Materials Project API key 단계: 선택 사항이다. 건너뛰어도 COD와 스타터 팩으로 바로 분석할 수 있다.
4. 설치가 끝나면 바탕화면이나 시작 메뉴의 DARA(DARA.exe)를 실행한다. 업데이트는 앱 오른쪽 위 Settings → Update app에서 원클릭으로 진행한다(10장).

### 소스 체크아웃(START.cmd) 실행

설치형 앱 대신 소스 폴더로 실행하려면 [https://github.com/youngboong/DARA-Desktop](https://github.com/youngboong/DARA-Desktop)에서 Code → Download ZIP을 받아 압축을 푼 뒤(한 폴더에 START.cmd, src, scripts, pyproject.toml이 보이면 준비 완료) START.cmd를 더블클릭한다. 첫 실행은 uv와 Python 3.12 설치(tools\), 프로젝트 환경(.venv) 생성, BGMN 내려받기, MP 키 입력 창, 서버 시작 순서로 진행되며 5~15분이 걸리므로 도중에 창을 닫으면 안 된다. 서버가 준비되면 브라우저에 http://localhost:8898이 열린다.

중간에 끊겨도 START.cmd를 다시 실행하면 멈춘 곳부터 이어 간다. 두 번째 실행부터는 설치 단계 없이 서버가 바로 뜬다.

![그림 1. START.cmd 첫 실행 때 뜨는 Materials Project API 키 입력 창. 입력한 키는 점으로 가려서 표시.](images/mp-key-dialog.png){height=170}

(1) Open Materials Project to get an API key: 키가 없을 때 MP 사이트를 여는 버튼. 그다음 순서는 10장 MP API 키 받기 참고.
(2) 키 입력 칸: 복사한 키를 Ctrl+V로 붙여 넣는 곳. 화면에는 점으로만 표시.
(3) Save and continue: 키를 저장하고 설치를 이어 가는 버튼. 칸이 비어 있으면 저장 대신 안내 문구 표시.
(4) Skip for now: 키 없이 넘어가고 이후 실행에서도 다시 묻지 않게 하는 버튼.

- 저장한 키는 Windows 사용자 환경변수 MP_API_KEY에 남아 다음 실행부터 자동으로 쓰인다.
- 키 상태는 Submit 화면 Advanced 카드의 MP 스위치 옆 태그에 표시된다. MP key valid는 정상, MP key rejected는 틀렸거나 폐기된 키, MP key not configured는 키 없음, MP key not verified는 인터넷 문제로 확인하지 못한 상태이고 Re-check를 누르면 다시 조회한다.
- 키 없이 쓸 때는 Reference databases에서 MP를 끄고 COD로 분석한다. 키를 나중에 넣거나 바꾸려면 10장을 참고한다.

### 종료와 여러 창

- 마지막 DARA 브라우저 창을 닫으면 약 20초 뒤 서버가 스스로 꺼지는데 대기 중이거나 실행 중인 분석이 있으면 끝날 때까지 켜져 있다. 바로 끄려면 START 창에서 Ctrl+C를 누른다.
- 서버가 떠 있을 때 START.cmd를 다시 실행하면 새 브라우저 창만 열리고 창 여러 개를 함께 써도 된다.
- START.cmd는 실행할 때마다 GitHub에서 새 버전을 확인한다(자세한 내용은 10장 업데이트).

## 02 분석 제출

Submit 화면에서는 아래 다섯 단계만 채우면 분석을 시작할 수 있다. 나머지 항목은 기본값으로 두어도 된다.

1. XRD pattern에 측정 파일을 끌어 놓거나 눌러서 고른다.
2. Analysis mode를 정한다.
3. Elements와 화학식 칸을 채운다.
4. Instrument profile과 Radiation을 확인한다.
5. 오른쪽 Run 카드의 실행 버튼(Search-match 모드는 Run search-match, Rietveld 모드는 Run analysis)을 누른다.

![그림 2. Submit 화면(1.3.23). Sample & pattern, Chemistry, Instrument & range, 오른쪽 Run 카드.](images/submit-top.png){height=240}

- **Sample & pattern**: 측정 파일 업로드(드래그 앤 드롭 또는 클릭), Sample name, User.
- **Chemistry**: Analysis mode(Search-match, Rietveld phase search, Known-phase refinement, Reaction check), Elements(Periodic table 버튼 포함), 화학식 칸(모드에 따라 Expected formulas, Phases to refine, Precursors).
- **Instrument & range**: Instrument profile(Register profile…, Calibrate profile…, FWHM curve…), Radiation / Synchrotron, 2θ range (°), Excluded 2θ intervals (°).
- **Run 카드**: 선택한 패턴과 모드 요약, 예상 후보 수와 실행 시간, 실행 버튼(Run search-match 또는 Run analysis).

### 1단계: 패턴 올리기

지원 형식은 .xrdml, .xy, .xye, .txt, .csv, .dat, .asc, .scn, .ras, .rasx, .brml, .raw(Bruker RAW v2만)이다. 읽기에 실패하면 문제가 된 줄 번호가 표시된다.

- XRDML 파일은 메타데이터를 읽어 가장 가까운 Instrument profile과 Radiation을 자동으로 고르는데 실제 슬릿/광학계와 다르면 직접 고친다.
- 파일 이름에서 화학식을 읽어 비어 있는 원소와 화학식 칸을 채운다(예: BiFeO3_800C_60min.xrdml → Bi, Fe, O). 이미 적어 둔 값은 그대로 두고 시간은 채우지 않는다. 온도는 Reaction check의 Temperature (°C)에만 채우며(예: Cr2O3-2MnO_1100C_60min.xrdml → 1100) 직접 입력한 온도가 있으면 그 값이 우선이다. Known-phase refinement에서는 화학식 칸을 채우지 않고 From the file name 옆의 Use … 버튼으로 제안만 한다. 제안된 값은 실제 시료와 맞춰 보고 쓴다.
- 올린 파일을 다른 파일로 바꿀 때 새 파일 이름에 원소나 화학식이 있으면 손으로 고친 값까지 그 이름의 값으로 바뀐다. 새 이름에 원소도 화학식도 없으면 칸은 그대로다. 파일을 지우면 화학식 칸과 자동으로 채운 원소가 비워진다.
- 파일을 올리면 측정 범위와 스텝이 파일 이름 옆에 나오고 미리보기 그래프가 그려진다. 맞는 장비 프로파일이 없거나 데이터에 확인할 점이 있으면 그 아래 메모로 알려 주는데 참고용이라 실행을 막지 않는다.
- 파일을 2~50개 한꺼번에 끌어 놓으면 Files 표가 나오고 파일마다 작업이 하나씩 만들어진다(7장 여러 파일과 시리즈 분석).
- Sample name(선택)은 Results 목록에 파일 이름 대신 보이고 검색에도 쓰인다.

### 2단계: Analysis mode 고르기

| 모드 | 쓰임과 입력 |
| --- | --- |
| Search-match(기본) | DB 상을 측정 피크와 맞춰 순위를 매긴다. 몇 초면 끝나고 양(wt%)은 내지 않는다. 결과는 같은 화면의 검색-매칭 작업 공간에 열린다(이 장 검색-매칭). |
| Rietveld phase search | 원소계 안에서 가능한 상을 찾아 Rietveld 정밀화로 양까지 구한다. 몇 분에서 몇 시간이 걸린다. Elements(예: Bi, Fe, O)를 넣거나 비워 두면 화학식에서 원소를 뽑고 Expected formulas에 적은 상은 후보에 반드시 들어간다. |
| Known-phase refinement | 구성 상을 이미 알고 있을 때 쓴다. Phases to refine에 적은 상(서로 다른 화학식 최대 12개)을 함께 정밀화하고 각 상의 DB 구조는 DARA가 고른다. 적지 않은 불순물이나 생성물은 찾지 않는다. 세부 규칙은 7장에서 설명한다. |
| Reaction check | Precursors, Temperature (°C), Atmosphere로 생성물을 예측해 피팅한다. 후보가 적어 빠르고 Materials Project 데이터가 필요하므로 MP를 끄면 실행할 수 없다. |

Search-match를 뺀 세 모드는 Rietveld 정밀화로 결과를 내므로 이 설명서에서는 Rietveld 모드라고 부른다.

### 3단계: 원소와 화학식

- Elements: 원소 기호를 쉼표로 구분해 넣거나 Periodic table에서 고른다(예: Fe, Ti, O). Search-match와 Rietveld phase search 모드에서 보이며(Known-phase refinement와 Reaction check는 화학식만으로 실행), 주기율표 원소는 누를 때마다 Off → Selected → Required → Off로 바뀐다(오른쪽 클릭으로 1클릭 해제, 하단 칩 클릭으로 Required 전환). Selected는 후보 상에 들어갈 수 있는 원소이고 Required는 상에 그 원소가 꼭 들어 있어야 한다는 뜻이다. 비워 두면 화학식에서 원소를 뽑아 쓴다.
- 잔류 전구체나 홀더 성분의 원소를 빠뜨리면 그 상은 처음부터 후보에 오르지 못한다.
- 화학식 칸: 이름이 모드에 따라 Expected formulas(Search-match, Rietveld phase search. 적은 상은 늘 후보에 들어간다), Phases to refine(Known-phase refinement), Precursors(Reaction check)로 바뀐다. 화학식을 쉼표로 구분해 넣고 Rietveld 모드에서 양까지 적으면 질량 균형 점검이 켜진다(이 장 뒤쪽 전구체 양 입력).

입력하거나 파일 이름에서 읽은 원소는 기본으로 탐색 허용 원소(Selected)로 들어가며 필수 조건은 걸리지 않는다. 특정 원소가 반드시 포함된 상만 걸러 보고 싶을 때만 Periodic table에서 그 원소를 한 번 더 눌러 Required로 지정한다. 적어 둔 화학식은 이와 상관없이 후보로 남는다.

![그림 3. Periodic table 주기율표. 클릭할 때마다 Selected → Required → Off로 전환.](images/periodic-table.png){height=210}

### 4단계: 장비 프로파일과 파장

![그림 4. 패턴을 올린 뒤의 Submit 화면. 원소/화학식, Instrument & range(FWHM curve… 포함), Run 버튼 활성화.](images/submit-instrument.png){height=215}

- **Instrument profile**: 장비, 검출기, 슬릿 조건 선택. 목록에 없으면 Register profile…로 등록하고(10장), 표준시료(Si, LaB6) 교정은 Calibrate profile…(10장), FWHM 곡선 확인과 저장은 FWHM curve…에서 진행한다. 등록과 교정은 별개이므로 결정 크기나 변형률 해석 전에는 표준시료로 검증한다.
- **Radiation / Synchrotron**: 실험실 광원(Cu, Co, Cr, Fe, Mo 등) 선택 또는 Synchrotron 켜고 Wavelength (Å) 직접 입력(예: 0.7293). 파일 기록 파장과 다르면 Wavelength mismatch 창이 뜬다(Submit anyway / Cancel).
- **2θ range (°) / Excluded 2θ intervals (°)**: 분석 범위와 제외 구간 지정(비워 두면 전체 범위).

### 5단계: 실행

Run 카드에는 패턴, 모드, 기본값과 다른 조건(Required 원소, 2θ 범위 등)이 요약되고 버튼은 모드마다 하나다. Search-match에서는 Run search-match(파일이 여러 개면 Identify all (N))를, 나머지 Rietveld 모드에서는 Run analysis를 누른다. User 칸은 비어 있으면 PC 사용자 이름으로 자동 채워지며 Run search-match는 사용자 이름 없이도 바로 열린다. Run analysis는 누르면 바로 작업이 만들어지고 시리즈이거나 오래 걸릴 것으로 예상될 때만 확인 창이 먼저 뜬다. Rietveld 모드에서 실행이 오래 걸릴 것 같으면 Run 카드에 예상 시간과 줄이는 방법이 나온다. 예상값은 대략적인 값이라 조건을 바꿀 때마다 새로 계산된다.

같은 브라우저에서는 마지막으로 제출한 User 이름과 설정(분석 모드, DB, 시간 제한, 장비, 파장, Final refinement controls)이 다음 Submit 화면에 미리 채워진다. 다만 패턴 파일, 원소/화학식, Sample name은 매번 새로 넣는다. 저장된 설정을 쓰는 동안 Run 카드 아래에 Saved defaults active가 보이고 옆의 Reset을 누르면 기본값으로 돌아간다.

### 검색-매칭

Run search-match를 누르면 입력 화면 위에 검색-매칭 작업 공간이 열리고 Back to setup으로 돌아온다. 제목 줄에는 파일 이름, 원소(예: Cr, Mn, O. Required 원소를 지정하면 Cr, Mn, O (required: Cr)), 예상 화학식, 파장이 나오고 오른쪽 끝에 Refine with Rietveld (n)과 Save identification이 있다.

![그림 5. Search-match 작업 공간(1.3.23). 왼쪽 상 이름이나 피크를 클릭하면 Try cell shift(0.01% 단위)가 해당 상으로 전환된다.](images/search-match.png){height=225}

- 그래프: Measured, Net, Residual 가운데 하나를 Linear, √I, Log에 맞춰 보여 준다. 그래프 머리에는 곡선 범례(Measured, Background, Residual)가 나오고 오른쪽 아래에는 마우스 위치의 2θ, d, 강도가 반투명 상자로 표시된다. 고른 상의 반사선은 패턴 아래에 상마다 한 줄씩 그리고 표에서 누르거나 마우스를 올린 후보는 패턴 위에 겹쳐 그린다. 확대한 뒤에는 Whole pattern으로 전체를 다시 본다. Strip Kα2는 화면에서만 Kα2 성분을 빼는 표시 기능이고 Range 버튼에서 2θ 범위와 제외 구간(현재 확대 구간 포함)을 바로 바꿔 다시 순위를 매길 수 있다.
- 배경을 정하는 곳은 Bg: Auto 버튼이다. Automatic에서는 Granularity와 Bending factor를 맞춘 뒤 Apply & re-rank를 누르거나 Cancel로 닫고 Manual points에서는 Edit points로 점을 옮긴 뒤 Confirm and re-rank를 누르면 다시 순위를 매긴다.
- 피크 확인과 Try cell shift: 그래프의 피크를 누르면 그 피크를 설명하는 고른 상(Explained by …)과 그 자리에 반사선이 있는 다른 후보가 나온다. 회색으로 칠한 2θ 구간(분석 범위 밖, 제외 구간)은 순위 계산에서 빠진 곳이다. 각 상의 왼쪽 이름이나 브래그 막대 레인을 클릭하면 Try cell shift 대상 상이 그 상으로 바로 전환되며, 0.01% 단위 슬라이더와 숫자 입력 칸으로 반사선 이동을 시험할 수 있다(화면 전용 도구이며 저장되지 않음).
- 순위표: Rank, Formula, Space group(음수 지수 및 공간군은 P1̄처럼 결정학 표준 overbar 표기), Source, Peaks(맞은 강한 피크 수), Intensity explained(순 강도 가운데 그 상이 설명하는 몫. 양이 아니다), Cell shift(피크에 맞추려고 참조 격자를 늘이거나 줄인 정도. 툴팁은 맞춘 2θ 이동량), Flags(suggested, weak, polymorph, theoretical, variant, 2θ shift at limit; 각 태그에 마우스를 올리면 뜻이 표시된다). ↑/↓로 행을 옮기고 Space나 Enter로 고른다.
- 순위표 위 도구: Search formula or ID(이 컴퓨터에 있는 구조에서 상을 찾아 추가), Elements(적어 둔 화학식에 필요한 원소를 끄면 그 화학식을 한 번에 빼고 재순위 매기는 버튼이 함께 뜬다), + CIF(로컬 CIF 파일을 바로 올려 순위 계산에 포함), Include computed structures 스위치, Run again.
- Selected phases(최대 12개): 고른 상마다 Peaks와 Intensity explained, weak: 2 % of intensity나 large shift: −1.8 % 같은 표시, 비슷한 다른 후보(Alternatives, Resolve via Rietveld)가 나온다. 대안 쌍의 두 상을 모두 고르면 호박색 주의 문구가 뜬다. 그 아래에 남은 미설명 피크(남은 피크가 없으면 Rest: peak-shape misfit and background)와 Next best match가 이어진다. Reset to suggestion은 DARA가 제안한 상 조합으로 되돌리는 버튼이다.
- Refine with Rietveld (n): 고른 상으로 Known-phase refinement 작업을 만든다.
- Save identification: 피팅 없이 저장한다. Rwp는 없고 양은 참조 강도비(RIR)로 낸 반정량값이며 Results 목록의 Verdict는 Identification이다.
- 저장한 결과의 작업 페이지: Peak matching only, not verified by a fit 표시가 붙고 상 표에는 상마다 Peaks와 Cell shift가 나온다. 작업 공간과 같이 Cell shift 값에 마우스를 올리면 맞춘 2θ 이동량이 나오고 이동량이 맞춤 범위 끝에 닿으면 2θ shift at limit 표시가 붙는다. Refine with Rietveld로 피팅해 검증하면 그 뒤로는 Open refinement (Task N)이 그 피팅을 연다. 정밀화가 취소되거나 실패하면 요약 줄에 그 작업 번호와 함께 was cancelled 또는 failed가 나오고 Refine with Rietveld로 다시 시작할 수 있다. Review matches는 작업 공간을 다시 연다. 다시 저장하면 새 작업이 생기고 원래 작업은 남는다.

## 02 분석 제출 (선택 설정)

아래 항목은 필요할 때만 바꾼다. 기본값과 다른 항목이 있으면 Advanced 카드 머리에 Changed: 와 그 항목 이름이 나오고 카드가 펼쳐진 채로 열린다.

![그림 6. 질량 균형 점검을 켜는 양 입력 예. Chemistry 카드의 화학식 칸에 몰 계수를 넣은 예와 칸 도움말.](images/submit-precursor-amounts.png){height=170}

(1) Elements: 원소 기호를 넣는다(예: Fe, Ti, O).
(2) 화학식 칸(Expected formulas, Phases to refine 또는 Precursors): 화학식과 양. 예시는 Fe2O3 1몰과 TiO2 2몰.
(3) 도움말 아이콘. 마우스를 올리면 입력 형식 안내 표시.
(4) 도움말 내용: 화학식 앞 몰 계수(Fe2O3, 2 TiO2) 또는 콜론 뒤 칭량 질량(In2O3:0.3022g, TiO2:0.2004g).

### 전구체 양 입력

Rietveld 모드에서 화학식 칸(Expected formulas, Phases to refine, Precursors)에 양까지 적으면 결과에서 질량 균형을 점검하고(5장) 양을 적지 않으면 점검을 건너뛴다.

- 몰 계수: Fe2O3, 2 TiO2 (계수가 없는 항목은 1)
- 칭량 질량: In2O3:0.3022g, TiO2:0.2004g (단위는 g, mg, mol, mmol. 생략하면 g)
- 양은 모든 항목에 적어야 하며 일부만 적으면 점검을 건너뛴다. 한 항목에 계수와 질량을 함께 쓰면 오류가 난다.
- 칸에 양이 없으면 파일 이름에서 읽어 온다(예: 2Fe3O4-3Y2O3_1000C_60min, In2O3_0p3022-TiO2_0p2004). 칸 입력이 우선하며 주의할 점은 5장에서 다룬다.

### 내부 표준(절대 정량)

시료에 결정질 표준물질을 정해진 양만큼 섞어 측정했다면 Chemistry 카드의 Internal standard (optional)를 펼친다(Rietveld 모드).

- Standard formula: 섞은 표준물질의 화학식(예: Si. 목록에는 Si, Al2O3, ZnO, CeO2, CaF2, LaB6가 있다). 표준물질의 원소는 Elements에 더해진다.
- Added amount (wt% of the mixture): 혼합물 전체에서 표준물질이 차지하는 무게 비율(0~100 사이).
- 제출할 때 넣지 않았어도 결과 화면에서 나중에 넣을 수 있다(3장).

### Reference databases와 속도 조절

![그림 7. 펼친 Advanced 카드. DB, 속도 조절, 최종 정밀화 조건, 참조 CIF.](images/submit-advanced.png){height=330}

(1) Reference databases: COD/MP 스위치와 MP 키 상태 태그(MP key valid), Re-check.
(2) MP E-hull cutoff (eV/atom) / Maximum MP structures: MP 후보를 받는 범위 설정.
(3) Reference screening limit (s), Maximum analysis time (min), Candidate pre-filter: 속도 조절 항목.
(4) Final refinement controls: Lattice tolerance, Preferred orientation, Peak broadening.
(5) Reference library CIFs: 서버에 저장해 둔 CIF 선택. 관리는 Reference CIFs…에서.
(6) Additional reference CIFs: 이번 작업에만 쓸 CIF를 올린다(Select CIF files).

COD(experimental)에는 실험 구조가, MP(computed supplement)에는 보충용 계산 구조가 들어 있다. MP E-hull cutoff(기본 0.05 eV/atom)와 Maximum MP structures(기본 100)를 늘리면 후보가 늘어나는 만큼 계산 시간도 함께 늘어난다.

<!-- widths: 140,347 -->
| 항목 | 동작 |
| --- | --- |
| Candidate pre-filter | 기본으로 켜져 있으며 참조 구조의 강한 피크가 측정 패턴에 없으면 그 구조를 미리 뺀다. 업로드, 라이브러리, 전구체 상은 이 단계에서 빠지지 않는다. |
| Reference screening limit (s) | 선별 단계에서 참조 하나에 BGMN이 쓸 수 있는 최대 시간이다. 기본 300 s, 입력 범위 60~1200이다. |
| Maximum analysis time (min) | 5~720분. 시간이 다 되면 그때까지 얻은 최선 결과를 미완료 표시와 함께 돌려주며 비워 두면 제한이 없다. |

### 2θ 범위와 최종 정밀화 조건

- 2θ range (°)를 비워 두면 측정 범위 전체를 쓴다. Add excluded interval은 홀더나 장비 아티팩트가 확인된 위치에만 쓴다. 범위나 제외 구간이 다른 작업끼리는 Rwp를 직접 비교하면 안 된다.
- Final refinement controls(Advanced 카드)의 기본 항목은 각각 Default (refine within limits), Default (harmonics, order 4), Default (refine size and strain)이다. 처음에는 기본값으로 두고 결과에서 문제를 찾은 뒤 한 항목씩 바꿔 가며 비교한다. 자유도를 늘려 내려간 Rwp는 그것만으로 상 동정을 입증하기에 부족하다.

### 참조 CIF 넣기

Reference library CIFs는 서버에 저장해 두고 여러 작업에서 다시 쓰는 구조이고(Reference CIFs… → Add CIF to library) Additional reference CIFs(Select CIF files)는 이번 작업에만 쓰는 구조다. 같은 상의 CIF를 여러 개 넣으면 정량값이 쪼개지므로 상 하나에는 CIF 하나만 넣는다. CIF를 구하는 방법은 10장을 참고한다.

### 다시 실행(Rerun…)

작업 페이지 제목 줄이나 Results 목록 행 끝 More actions 메뉴(…)의 Rerun…을 누르면 원래 패턴과 조건이 채워진 Submit 화면이 열린다. 바꿀 항목만 고쳐 제출하면 원본은 그대로 남고 새 작업이 생긴다. 패턴을 바꾸려면 Replacement pattern (optional)에 새 파일을 올리면 된다. 원래 작업에 올린 CIF를 다시 쓸지는 Reuse N saved reference CIFs 스위치로 정한다.

한 결과의 상 구성을 다른 파일에 그대로 적용하는 방법(Apply phase set to files…)과 여러 패턴을 한 번에 내는 배치/시리즈는 7장에서 설명한다.

## 03 결과 확인

![그림 8. Results 목록(1.3.23). 판정, Rwp, GOF, 최종 상, 제출 시각, 사용자, + New analysis, Export table (CSV).](images/results.png){height=245}

- **상단 거르기 및 도구**: Sample or file name 검색 칸, 사용자 선택(All users 또는 특정 사용자), Status 및 Verdict 필터, Export table (CSV), + New analysis 버튼. 작업을 2~100개 체크하면 Compare patterns (n)이 열린다.
- **표 열**: ID, Name(동일 파일 반복 실행 시 n runs 링크, 채택 표시), Verdict(High, Check, Expert review, Identification, No fit, Failed), Rwp (%), GOF, Final phases (wt%), Submitted, User.
- **행 끝 도구**: 결과 ZIP 내려받기 버튼과 More actions(…) 메뉴(Rerun…, Delete…, 실패 작업의 Retry with …, 진행 중 작업의 Stop / Remove from queue).

| Verdict | 의미 |
| --- | --- |
| Queued / Running | 대기 중 / 분석 중. 작업 페이지에서 진행 단계와 처리한 수(예: 1 / 4 fits refined, ~5 min remaining)를 볼 수 있고 Stop analysis(대기 중이면 Remove from queue)로 멈출 수 있다 |
| High / Check / Expert review | 완료. 종합 판정 등급이므로 작업 페이지의 종합 판정부터 본다 |
| Identification | 저장한 검색-매칭 결과(툴팁: Search-match identification: not verified by a Rietveld fit.). 피팅이 없으므로 작업 페이지의 Refine with Rietveld로 검증한다 |
| No fit | 검색은 끝났는데 피팅이 나오지 않았다(Verdict 거르기에서는 No fit found). 어떤 설정을 넓힐지 작업 페이지에서 확인한다 |
| Failed | 실패. 태그에 마우스를 올리면 원인 요약이 뜬다. 재시도 방법은 9장을 참고한다 |
| Stopping / Cancelled | 중단 처리 중 / 중단 완료 |

### 작업 페이지 구성

작업 페이지는 위에서부터 이 순서로 놓인다.

1. 제목 줄: 작업 이름, Previous/Next(목록의 이웃 시료), Download 메뉴(4장), Rerun…, More actions 메뉴(Apply phase set to files…, Apply phase set to series…, Delete…). 검색-매칭에서 온 작업에는 Review matches가 더 있다.
2. 종합 판정: 등급과 이유(미설명 피크의 2θ 값을 누르면 그래프가 그 위치 ±1°로 확대된다), Rwp, GOF, DW, Specimen displacement, 상과 양, 보고 있는 피팅의 Adopt(High confidence이고 아직 채택 전이면 주 버튼 Adopt v1).
3. Fits (N) 표와 그 아래 피팅 그래프. 표의 행을 누르면 그 피팅이 그래프에 그려지고 Open fit workspace를 누르면 피팅 창이 열린다(6장).
4. Cautions: 자동 점검 결과.
5. Phases 표: 상별 판정, wt%, 격자상수, 결정 크기. 내부 표준이 있으면 그 아래로 절대 정량 표가 이어진다.
6. Versions 표(6장), Lab notes(메모), Run details(Pattern file, Analysis mode, Submitted, Peak diagnostics, Mass balance와 접힌 Analysis settings).

![그림 9. High confidence 작업 페이지(1.3.23, Task 6). 제목 줄, 종합 판정 막대, overbar (hkl) 피팅 그래프, Open fit workspace, Add internal standard… 및 Copy phase table.](images/task-high.png){height=250}

- **제목 줄**: 이전 화면 경로(Results > Task N), Download(보고서, Interactive Figure, 내보내기), Rerun…, More actions(…).
- **종합 판정 막대**: 등급 배지(High confidence), Rwp, GOF, DW, Specimen displacement, 상별 wt% 요약, Adopt v1 버튼, ?(판정 기준 설명 팝업/링크).
- **그래프 도구**: Scale, hkl 토글(음수 지수는 결정학 표준 overbar 표기), Max residual, Reset zoom, Open fit workspace.
- **Phases 영역**: Add internal standard…(내부 표준 나중에 추가)와 Copy phase table(표 복사).

### 종합 판정

종합 판정에는 그 등급이 나온 이유가 최대 네 개까지 적힌다. 등급은 통계량이 문턱값을 넘었는지로 정한 판정이어서 확률과는 성격이 다르다.

| 등급 | 조건(하나라도 해당하면 그 등급) |
| --- | --- |
| High confidence | 아래 두 등급의 조건에 하나도 해당하지 않는 경우 |
| Check recommended | Ambiguous 상이나 5 wt% 미만의 Weak evidence 상, 같거나 거의 같은 구조의 상 두 개, GOF 3 초과, significant 피크 1~3개, 시료 변위 Warning, 넓은 배경 언덕, 선별 시간을 넘긴 참조, 최대 분석 시간 도달로 중단, 참조 구조가 하나도 없는 화학식, 질량 균형 편차 0.20 초과, 정밀화된 상 없음 |
| Expert review recommended | 5 wt% 이상인 상의 Weak evidence, 정밀화가 실패한 상, significant 피크 4개 이상 또는 높이 합 20% 이상, Rwp 25% 초과, GOF 4 초과, 시료 변위 Severe, 최종 정밀화가 피팅 절반 이상에서 실패, 참조의 25% 이상 미선별 |

GOF 조건은 강도가 카운트일 때만 적용된다.

미설명 피크 때문에 등급이 내려갔다면 그 이유가 종합 판정에 피크 위치와 함께 적히고(각 2θ 링크를 누르면 그래프가 ±1°로 확대된다) Run details의 Peak diagnostics 줄에는 개수가 나온다. significant 미설명 피크가 있을 때는 종합 판정에 Search unexplained peaks 버튼이 생기는데 이 버튼을 누르면 피팅 창과 Add phase 창이 함께 열리면서 그 피크들로 후보 검색이 바로 시작된다(6장).

![그림 10. Check recommended 예시(Task 23). significant 미설명 피크 2개(31.93°, 46.58°) 때문에 내려간 등급. 점선 위치에서 중간 부분 생략.](images/task-check.png){height=125}

(1) Check recommended 판정.
(2) 등급을 낮춘 이유: significant 미설명 피크의 위치와 크기.
(3) Search unexplained peaks: 피팅 창과 Add phase 창을 함께 열고 그 피크들로 후보 검색을 시작하는 버튼.
(4) Peak diagnostics(지금은 Run details 안)의 Unexplained 태그: significant 및 minor 피크 수.
(5) 적합도: Rwp, GOF, DW(지금은 종합 판정 줄). Rwp에 마우스를 올리면 Rp, Rexp, χ², 2θ 범위, 데이터 점 수, 반복 수까지 표시.
(6) Specimen displacement: 시료 변위(mm). 장비 반경을 모르면 대신 Peak shift(30° 2θ에서 피크 이동).
(7) Cautions: 판정과 구분해서 보는 자동 점검 결과 모음. 종합 판정에 이미 나온 항목은 빼고 제목 옆에 "N more in the summary above"로 개수만 표시.

### 상별 판정(Verdict)

정밀화된 상에는 저마다 Confident, Ambiguous, Weak evidence 중 하나가 붙고 태그에 마우스를 올리면 근거 수치를 볼 수 있다.

- wt%가 표준편차의 3배 이상이면 Confident 쪽이고 2배 미만이거나 1 wt% 미만이면 Weak이다.
- 그 상이 빠진 다른 피팅의 Rwp가 거의 같으면 Ambiguous가 되며 이때 툴팁에서 대안 피팅을 확인할 수 있다.
- MP 계산 구조라면 격자가 참조값에서 1.5% 넘게 움직였을 때 감점된다.

### 미설명 피크 등급

Unexplained 태그의 숫자는 관측 피크 가운데 계산 패턴이 재현하지 못한 피크의 개수다. 이 피크들은 높이(최강 피크 대비)와 S/N으로 나누며 피팅 그래프에서는 significant 피크를 채운 삼각형, minor 피크를 빈 삼각형으로 구분한다.

<!-- widths: 90,397 -->
| 등급 | 기준과 영향 |
| --- | --- |
| significant | 최강 피크의 2% 이상이면서 S/N 8 이상. 등급 판정에는 이 종류만 반영된다 |
| minor | noise와 significant 사이. 참고용으로만 표시된다 |
| instrument | 약한 피크로 위치가 강한 반사의 Cu Kβ, W Lα1 자리와 일치한다. 장비에서 생겼을 수 있다 |
| noise | 최강 피크의 0.5% 미만이거나 S/N 3 미만 |

미설명 피크 위치가 어떤 상의 강한 반사와 맞으면 "Positions are consistent with trace ..." 형태로 미량상 후보가 뜬다. 판정에는 반영되지 않는 힌트이므로 여기 나온 상은 Add phase로 넣어 검증한다(6장).

### Cautions와 시료 변위

- Cautions: 자동 점검 결과를 모아 둔 곳이다. Durbin–Watson 1 미만(esd 과소평가 가능), 넓은 배경 언덕, 질량 균형 같은 항목이 여기 들어간다.
- Specimen displacement: 0.3 mm 이하 OK, 0.3 mm 초과 Info, 1.0 mm 초과 Warning, 2.0 mm 초과이거나 정밀화 한계에 닿으면 Severe. 장비 반경을 모르면 30° 2θ에서의 Peak shift로 같은 기준(0.17°, 0.55°, 1.1°)을 쓴다.
- 변위가 크면 모든 피크가 한꺼번에 밀리므로 격자상수와 상 매칭 결과를 조심해서 읽고 시료 높이와 장비 프로파일부터 다시 살펴본다.

## 03 결과 확인 (피팅 목록과 채택)

![그림 11. 작업 페이지의 Fits (N) 표(위)와 Phases 표(아래)(Task 41, v3 채택 뒤). 점선 위치에서 그 사이 부분(피팅 그래프 등) 생략.](images/task-high-lower.png){height=266}

(1) Compare fits: 비교 창 열기(6장). 피팅이 둘 이상일 때만 사용 가능.
(2) Composition (wt%): 피팅별 상 구성과 wt% 막대. 왼쪽 Fit 열의 C1, C2 … 번호.
(3) Rwp, GOF, Unexplained, Cautions: 피팅별 지표. 머리글을 눌러 정렬.
(4) Actions: Open(피팅 보기), Adopt(채택), 내려받기.
(5) Verdict: 상별 판정(Confident, Ambiguous, Weak evidence).
(6) wt% ± e.s.d.: wt%와 표준편차. 피팅마다 값이 갈리면 Uncertain amount 태그와 피팅 사이 범위 표시.
(7) Lattice parameters: 격자상수와 표준편차. 공간군 대칭으로 정해지는 값은 흐리게 표시, DB 값에 고정된 축에는 fixed (DB) 태그.

Fits (N) 표의 Confidence 열은 피팅끼리 등급이 다를 때만 보인다.

### 피팅 표 읽기

- Fits (N) 표는 Rwp, GOF, Unexplained, Cautions, Confidence 열로 정렬할 수 있다. 선별 단계 값만 있는 피팅에는 Screening 태그가 붙는다.
- 화학식과 공간군이 모두 같고 DB 항목(COD/MP 번호)만 다른 결과는 Rwp가 가장 낮은 하나만 남기고 합친다. 합친 결과는 표에 따로 나오지 않고 피팅 창의 피팅 선택 상자에 C1, other reference (…) 형태로 남는다. wt% 막대에 마우스를 올리면 그 상의 DB 항목과 함께 N other matching records 아래에 같은 상의 다른 DB 항목이 나온다. 공간군이 다른 다형체는 합치지 않고 따로 남긴다.
- 행을 누르면 그 피팅이 아래 그래프에 나오면서 페이지 전체가 그 피팅 기준으로 바뀌는데 Show v1이나 Show the adopted fit을 누르면 원래대로 돌아온다.

### 채택과 메모

- 채택 버튼은 종합 판정의 Adopt(보고 있는 피팅. High confidence이고 아직 채택 전이면 주 버튼 Adopt v1), Fits 표의 Adopt, Versions 표의 Adopt(6장), 피팅 창의 Adopt this fit(6장), 비교 창의 Adopt B(6장)에 있다. 다른 피팅이 이미 채택돼 있으면 바꿀지 먼저 묻고 채택을 풀려면 Versions 표의 Remove adoption을 누른다.
- 메모는 페이지 끝 Lab notes에 적고 Save notes로 저장한다. 메모가 저장되지 않은 상태에서 보고서를 내려받으면 자동으로 저장한 뒤 내려받는다.
- 제목 줄 Download 메뉴는 지금 화면에서 보고 있는 피팅 기준으로 내보내고(다른 피팅이나 버전은 Fits/Versions 표나 피팅 창에서 선택) 작업 전체 요약 표와 전체 결과 ZIP도 같은 메뉴에 있다.
- Quick check 버전은 채택할 수 없다(6장).

### Known-phase refinement 결과 줄

Known-phase refinement 작업에서는 Phases 표 아래에 정량되지 않은 상이 한 줄씩 붙는다. 이 줄들은 자동 피팅(v1) 기준이어서 재정밀화한 버전을 채택하면 작업 페이지에서는 숨겨진다.

- ZnO: not detected (…): 최종 피팅에 남지 않은 상이며 그 이유가 괄호 안에 붙는다.
- … no reference structure found (enable Materials Project or add a CIF): 켜 둔 DB에서 구조를 찾지 못한 경우로 이때 전체 등급은 최소 Check recommended가 된다.
- … not checked (the time limit was reached): 분석 시간 제한 때문에 확인하지 못했다.
- COD에 구조가 없어 Materials Project에서 가져온 화학식도 여기에 표시된다.

각 줄의 뜻과 판정 규칙은 7장에서 설명한다.

### 내부 표준 결과

제출할 때 내부 표준을 넣었으면 Phases 표 아래에 Absolute quantification (internal standard …) 표가 나온다. 넣지 않았어도 Phases 표 제목 줄의 Add internal standard…로 나중에 넣을 수 있고(피팅된 상 목록을 먼저 보여 준다) 넣은 표준은 Edit로 고치거나 Remove standard로 지울 수 있다.

- Of mixture (wt%): 표준물질을 포함한 혼합물 기준 양. Of sample (wt%): 표준물질을 뺀 시료 기준 양.
- Amorphous and unidentified: 모델에 없는 비정질/미동정 성분의 양이며 불확도 2배 안에서 0과 같으면 0 (not detected)로 표시된다.
- 표준물질이 피팅된 상에 없으면 절대량은 계산하지 않는다. 피팅된 표준물질 양이 넣은 양보다 많으면(비정질 분율이 0 미만) 칭량값, 표준물질 순도, 미세흡수를 확인한다. 표준물질 상이 제대로 정밀화되지 않았으면 절대량이 불확실하다는 경고가 뜬다.
- 표준물질 화학식과 맞는 피팅된 상이 여러 개면 Choose phase로 표준 상을 고른다.

## 04 보고서와 내보내기

보고서, 그림, 내보내기는 모두 Download 메뉴에서 받는데 이 메뉴는 세 곳에 있다.

<!-- widths: 150,337 -->
| 위치 | 대상 |
| --- | --- |
| 작업 제목 줄 Download | 지금 화면에 표시된 피팅(기본값과 다르면 괄호로 표시) |
| 피팅 창 Download this fit | 피팅 창에서 보고 있는 피팅 |
| Versions 표 행 끝 … | 그 버전의 Report(PDF + Word, HTML)와 Export for… |

<!-- widths: 170,317 -->
| 메뉴 항목 | 내용 |
| --- | --- |
| Report → PDF + Word | 논문형 영문 보고서. PDF와 편집할 수 있는 Word(.docx)가 ZIP 하나로 묶여 내려온다. PC에 Edge나 Chrome이 없으면 PDF 자리에 HTML이 들어간다. |
| Report → HTML | 같은 보고서를 인터넷 없이 열리는 HTML 파일 하나로 받는다. |
| Figure… | 실시간 미리보기와 직접 편집을 지원하는 학술지형 그림 창(아래 Interactive Figure 편집과 저장 참고). Width(85 또는 170 mm), Format(PNG, SVG, PDF), DPI(300 또는 600), 2θ range(Full, Custom, 현재 확대 구간), Miller indices(Shown, Hidden) 선택 |
| Export for… | Profex / BGMN (.sav + .str), TOPAS (.inp starting model), GSAS-II (CIF + data), HighScore (CIF + data) |
| All fits table (CSV) | 제목 줄 메뉴 전용이다. 최종 결과, 채택한 버전, 각 피팅의 상별 wt%, 표준편차, 격자상수, 품질 지표 |
| All results (ZIP) | 제목 줄 메뉴에만 있다. 계산 산출물 전체(.lst 포함). Fits 표와 Results 목록의 내려받기 버튼으로도 받는다. |

- Lab notes에 저장하지 않은 변경이 남아 있어도 보고서를 받으면 자동으로 저장된다.
- Quick check 버전으로는 보고서도 내보내기도 받을 수 없으니 먼저 Refine all phases로 전체 정밀화 버전을 만든다(6장).
- 결과 ZIP의 refined_cifs/에 들어가는 CIF는 정밀화된 격자를 넣은 것이고 원자 위치와 점유율은 참조 CIF 값 그대로다(구조 정밀화 버전은 6장). 정밀화 구조를 만들지 못한 상은 참조 CIF를 reference_cifs/에 넣는다.
- Results 목록의 Export table (CSV)은 여러 작업을 한 표로 묶고 피팅 창 Peaks 탭의 Download CSV로는 반사 목록(hkl, 2θ, d, 강도, FWHM)을 저장한다.

### Interactive Figure 편집과 저장

Download → Figure…를 열면 Matplotlib로 생성된 논문용 그림 위에서 마우스로 라벨과 주석을 직접 편집한 뒤 PNG, SVG, PDF로 저장할 수 있다.

![그림 12. Interactive Figure 편집 창(1.3.23). Select / Move, Add hkl, Add text 도구와 Style, Labels 탭.](images/figure-editor.png){height=240}

- **상단 도구**: Select / Move(범례, hkl 라벨, 텍스트 상자 드래그 이동), Add hkl(원하는 피크를 눌러 특정 밀러 지수 추가), Add text(자유 텍스트 상자 추가), Undo, Reset edits.
- **선택 플로팅 바**: hkl 라벨을 누르면 지시선(Line), 위치 초기화, 삭제 버튼이 뜨고, 텍스트 상자를 누르면 내용, 색상, 테두리(Box), 글꼴 크기, 삭제 버튼이 바로 표시된다.
- **오른쪽 Labels 탭**: Phase names(범례 상 이름 변경), Legend 표시/숨김 및 위치 초기화, Axis labels(X, Y축 제목 수정), Hidden hkl(숨긴 지수 클릭 복원), Added items 목록.
- **오른쪽 Style 탭**: 2θ range, Width(85 또는 170 mm), Format(PNG, SVG, PDF), DPI(300 또는 600).

## 04 보고서와 내보내기 (보고서 내용)

![그림 13. 논문형 영문 보고서(HTML) 앞부분(1.3.23, Task 6). 제목, 1. Summary, 2. Experimental and methods, Table 1 순서.](images/report.png){height=245}

- **제목 및 작성 정보**: "XRD phase analysis — 파일 이름", Task 번호, 생성 날짜, DARA 버전.
- **1. Summary / 2. Experimental and methods**: 종합 판정, 상별 wt% ± esd, Rwp 및 GOF, 측정/정밀화 방법 문단과 Table 1 Analysis conditions.
- **음수 지수 표준 표기**: HTML, PDF, 편집용 Word(.docx) 보고서와 그림 모두 공간군 기호 및 음수 밀러 지수(hkl)를 결정학 표준 overbar로 출력한다.

<!-- widths: 150,337 -->
| 절 | 내용 |
| --- | --- |
| 1. Summary | 종합 판정(High confidence가 아니면 강조 상자에 표시), 상별 wt% ± esd, Rwp 및 GOF. Lab notes 메모가 있으면 그 아래 1.1 User review notes로 바로 이어진다 |
| 2. Experimental and methods | DARA 및 BGMN 버전, 파장, 장비, 데이터 범위, 정밀화 변수를 두 짧은 문단으로 정리한다. Table 1 Analysis conditions: 분석 모드, 원소, 전구체 화학식, 장비 프로파일, 장비(Reaction check면 예측 온도) |
| 3. Results | 피팅 그림, Fit statistics 표(Rwp, Rp, Rexp, GOF, DW, 시료 변위), Phase quantification 표(상, 공간군, wt% ± esd, 격자상수, 결정 크기, 미세변형, 판정, 참조). 미세변형 값이 하나도 없으면 그 열은 빠진다. 내부 표준이나 구조 정밀화가 있으면 해당 소절이 따라붙는다 |
| 4. Assessment | Phase verdicts, Mass balance, Unexplained peaks, Review cautions(경고 항목이 있으면 강조 상자). 원소 몰분율 표는 질량 균형이 허용 범위를 벗어났을 때만 들어간다 |
| 5. Limitations | 상대 wt%, esd 범위 등 해석상 한계 |
| 6. References | DARA, BGMN, COD, Materials Project, pymatgen 등 |

보고서 표는 문자열, 격자상수, 판정 열은 왼쪽, 수치 열은 가운데 및 오른쪽으로 맞춰 읽기 쉽게 정렬하고 표 번호는 표가 들어간 순서대로 매긴다.

![그림 14. Interactive Figure 편집으로 저장한 고해상도 PNG 예시(Task 6). 텍스트 주석, 커스텀 범례명, overbar (hkl) 반영.](images/figure.png){height=235}

- **곡선과 범례**: Observed(빈 원), Calculated(실선), Background(회색선), Difference(하단 차이 곡선)와 상별 Bragg 반사 막대.
- **편집 결과 반영**: Figure… 창에서 옮기거나 추가한 hkl(overbar 표기), 텍스트 상자, 바꾼 범례 및 축 이름이 저장 파일(PNG, SVG, PDF)에 그대로 출력된다.

제외 구간이 있으면 그 자리에 회색 띠를 칠한다.

## 05 결과 해석 시 주의

- wt%는 상대값이다. 모델에 넣은 결정상끼리 합이 100%가 되게 정규화했기 때문에 비정질이나 미동정 물질은 이 값에서 빠져 있다. 배경에 넓은 언덕이 보이면 비정질 성분을 의심하고 절대량이 필요할 때는 내부 표준을 쓴다(2장).
- ± 값은 BGMN이 추정한 표준편차라서 우선 배향, 미세흡수, 시료 변위, 잘못된 구조 모델 같은 계통 오차는 들어 있지 않다. Durbin–Watson 주의가 떴다면 실제 불확도는 이보다 크다.
- MP 계산 구조는 격자가 몇 %씩 어긋나기 쉽다. 최종 상이 계산 구조뿐이면 같은 화학식의 실험 CIF로 다시 정밀화해 본다.
- 후보를 찾는 범위는 COD, MP, 사용자가 넣은 CIF뿐이다. 그래서 significant 미설명 피크가 남는다면 원소 목록에서 빠뜨린 원소는 없는지, 새로운 상일 가능성은 없는지 검토한다.
- High confidence라도 틀릴 수 있으니 시료 이력, 합성 조건, 가능하면 다른 분석법(SEM-EDS, XRF 등) 결과와 대조한다. 상 조합은 Rwp가 낮다는 것 하나로 확정하지 말고 미설명 피크, 강도 차이, 판정 근거까지 함께 보고 정한다. 최종 판단과 채택 근거는 Lab notes에 남겨 둔다.

![그림 15. 질량 균형 caution 예시(Task 22, 2Fe3O4-3Y2O3). 종합 판정의 이유(위)와 Cautions(아래). 점선 위치에서 중간 부분 생략.](images/task-mass-balance.png){height=100}

(1) 종합 판정. significant 미설명 피크 1개 때문에 Check recommended이고 질량 균형은 등급을 바꾸지 않는 caution 수준.
(2) 판정 이유 목록의 "Mass balance: …" 문장. 상 분율로 계산한 Fe:Y = 0.65:0.35, 파일 이름의 전구체 비율 0.50:0.50, 최대 편차 0.15.
(3) Cautions: 종합 판정에 이미 적힌 3개 항목(질량 균형 포함)은 "3 more in the summary above"로 개수만 표시.

### 질량 균형 점검 읽기

전구체 양이 있는 작업에서만 이 점검이 동작한다(2장 전구체 양 입력). 정밀화된 wt%를 원소 몰분율로 환산해 전구체의 원소 비와 견주고 원소별 차이 가운데 가장 큰 값(최대 편차)으로 등급을 정한다. O, H, C, N은 비교 대상에서 빠진다. Run details의 Mass balance 줄과 보고서 문장은 최대 편차와 허용 한계를 소수 셋째 자리까지 표시한다(예: largest difference 0.091, limit 0.107). Known-phase refinement에서는 적은 화학식 가운데 파일 이름에 나온 것만 칭량한 전구체로 보고 이름에 없거나 검출되지 않은 화학식은 이 점검을 막지 않는다.

<!-- widths: 110,377 -->
| 최대 편차 | 결과 |
| --- | --- |
| 0.10 이하 | 메시지 없음 |
| 0.10~0.20 | caution. 판정 이유에 한 줄이 추가되고 등급은 그대로다 |
| 0.20 초과 | warning. 종합 등급은 최소 Check recommended가 된다 |

예를 들어 Fe2O3 + 2 TiO2가 Fe2TiO5 + TiO2로 반응했다면 75/25 wt%가 나와야 하는데 26.8/73.2로 정량되면 Fe:Ti = 0.18:0.82(편차 0.32)여서 warning이 뜬다.

### 질량 균형 편차의 원인

경고만 보고는 비율이 어긋났다는 사실까지만 알 수 있으므로 원인은 아래 순서로 좁혀 간다.

- 입력 문제부터 확인한다. 전구체 양과 파일 이름 속 계수가 실제 칭량과 같은지 대조한다. 파일 이름에서 숫자 없는 화학식은 계수 1로 읽으므로 Fe2O3-TiO2_800C_60min.xrdml은 1:1(몰)로 해석되고 실제 비율이 다르면 근거 없는 경고가 뜬다. 이때는 이름에 계수를 넣거나(예: Fe2O3-2TiO2_...) Rerun…에서 칸에 양을 직접 적어 다시 제출한다.
- 고온에서 Bi, Pb, Li, Na, K 등이 일부 날아갔다면 편차는 휘발 손실이라는 실제 현상일 수 있다.
- 비정질 및 미동정 상: 그 상에 들어간 원소가 계산에서 빠지므로 비율이 치우친다. 배경 언덕이나 significant 미설명 피크가 있는지 함께 본다.
- 미반응 및 누락 상: 남은 전구체나 중간상이 모델에 없으면 편차가 커지므로 힌트가 있을 때 Add phase…로 넣어 비교한다.
- wt% 자체가 틀렸을 수도 있다. 우선 배향, 미세흡수, 잘못된 구조 모델이 이런 정량 문제를 일으키는데 Ambiguous 상이나 Durbin–Watson 주의가 함께 있으면 이쪽을 먼저 의심한다.

## 06 결과 다듬기 (피팅 창)

이 장에서 다루는 기능은 자동 결과를 검토하고 고칠 때 필요하다. 처음이라면 3장까지만 읽어도 결과를 확인하고 보고서를 받을 수 있다.

작업 페이지에서 Open fit workspace를 누르거나 피팅/버전 행의 Open을 누르면 피팅 창(Fit workspace)이 열린다. 맨 위 줄에 피팅 선택 상자, Adopt this fit(이미 채택됐으면 Adopted 옆 Remove adoption), Add phase…, Refine 메뉴(Choose reference phases…, Exclude 2θ intervals…, Structure…, 버전을 보고 있으면 Delete this version…), Parameters, Download this fit, Compare…가 있고 그 아래로 적합도 배지, 피팅 그래프, 높이 조절 막대와 Expand table 버튼, 탭(Phases, Peaks, 구조 정밀화 결과가 있으면 Structure)이 이어진다.

- 피팅 선택 상자에는 Automatic(v1 (automatic fit)), Fits(예: C2 — Rwp 6.24 %), Versions(예: v2 — Added Fe2O3 — Rwp 2.64 %) 묶음이 차례로 나온다. 같은 상을 다른 DB 항목으로 정밀화한 결과는 그 피팅 바로 뒤에 C1, other reference (…) 형태로 나온다.
- Parameters: 오른쪽에 정밀화 조건 패널을 연다. Lattice tolerance(Default, Tight (±0.5 %), Loose (±5 %), Fixed (0 %), Custom), Preferred orientation, Peak broadening(Refine (size + strain), Instrument only), Background(Auto 또는 Polynomial과 Background polynomial terms, Edit points…)를 바꾸고 Apply & refine을 누르면 새 버전으로 다시 정밀화한다.
- Phases 탭: 상 표와 Cautions. 상마다 … 메뉴가 붙는다(이 장 상 제거와 대안 피팅 보기).
- Peaks 탭: 이 피팅의 반사 목록(hkl, 2θ, d, 강도, FWHM). 상별로 걸러 볼 수 있고 Download CSV로 저장한다.
- 그래프 위 도구: Scale(강도 축 눈금), Auto-Y, Profiles(상별 프로파일), Bragg(Bragg 위치), hkl(보이는 강한 반사의 밀러 지수), Annotate(그래프에 글 달기), Display 메뉴(d axis, Markers(미설명 피크 등 진단 표시), Labels, 화면에만 적용되는 Strip Kα2와 Smooth), Max residual(잔차가 가장 큰 곳으로 이동), Reset zoom.

![그림 16. 피팅 창(1.3.23, Task 6). 상단 도구 줄, overbar (hkl) 그래프, 아래 Phases / Peaks 탭.](images/fit-navigation.png){height=235}

- **맨 위 도구 줄**: 피팅/버전 선택 상자, Adopt this fit, Add phase…(그림 20), Refine 메뉴(Choose reference phases…, Exclude 2θ intervals…, Structure…), Parameters, Download this fit, Compare…(그림 22).
- **그래프 도구**: Scale, Auto-Y, Profiles, Bragg, hkl, Annotate, Display(d axis, Markers, Labels, Strip Kα2, Smooth), Max residual, Reset zoom, ⓘ 조작 안내.
- **아래 패널**: Phases 탭(상별 판정, wt%, 격자상수, Copy phase table, Expand table)과 Peaks 탭(overbar hkl 반사 목록 및 CSV 저장).

### 그래프 조작

<!-- widths: 150,337 -->
| 동작 | 결과 |
| --- | --- |
| 왼쪽 버튼 끌기 | 확대 상자. Auto-Y가 켜져 있으면 2θ 범위만 바뀐다 |
| Shift+끌기, 오른쪽 버튼 끌기 | 2θ 방향 이동 |
| 마우스 휠 | 커서 위치 기준 2θ 확대/축소(한 칸에 1.25배) |
| 더블클릭, Reset zoom | 전체 패턴 보기로 복귀 |
| 범례의 상 이름 클릭 | 그 상의 프로파일과 Bragg 위치 표시 |
| 점에 마우스 올리기 | 2θ, d(Å), 강도 표시. Bragg 반사 표시 위라면 hkl(음수 지수는 (112̄)처럼 overbar 표기)과 Intensity까지 보인다 |
| 피크 클릭, Shift+클릭 | 그 피크로 참조 구조 검색(Add phase 창) |

확대/축소와 이동은 측정 2θ 범위 안에서만 되고 비교 창도 피팅 창과 같은 방식으로 움직인다. 단축키 목록은 피팅 창에서 ?를 누르거나 Keyboard shortcuts를 누르면 열린다. 넓은 모니터에서는 작업 페이지 내용이 최대 1920 px 폭까지 펼쳐진다.

## 06 결과 다듬기 (빠른 재정밀화와 버전)

완료된 작업에서도 상을 더하거나 빼서 그 자리에서 다시 정밀화할 수 있다(빠른 재정밀화). 결과는 같은 작업 안에 v2, v3 … 버전으로 쌓이며 원래 자동 분석(v1)은 그대로 남는다.

- 재정밀화는 피팅 창의 Add phase…, Refine 메뉴(Choose reference phases…, Exclude 2θ intervals…, Structure…), Parameters 패널의 Apply & refine, 상 표의 … 메뉴(Refit without this phase…)에서 시작한다.
- DB를 다시 검색하지 않고 바꾼 상 조합이나 조건만 다시 정밀화하며 바꾸지 않은 패턴, 장비, 파장, 2θ 범위, 제외 구간, 정밀화 조건은 원래 값을 그대로 쓴다.
- 대부분 수십 초 안에 끝나고 한 작업에서는 한 번에 하나만 실행된다. 피팅 창을 닫아도 계산은 계속되지만 Cancel하면 버전이 만들어지지 않는다.
- 끝나면 "Version vN ready (Rwp … %)" 알림과 함께 새 버전이 열린다. Choose reference phases…나 Refit without this phase…로 만든 버전은 비교 창이 곧바로 열린다.
- 같은 조건으로 다시 정밀화하면 계산 없이 저장된 버전을 연다("Identical to vN; opened existing version."). 단 DARA를 업데이트한 뒤라면 같은 조건이어도 새로 계산한다.
- 예전 버전에서 끝난 작업은 첫 재정밀화 때 Baseline (current code) 버전(지금 코드로 다시 계산한 기준)이 먼저 생기고 이후 비교는 이 버전을 기준으로 한다.
- 진행 막대에는 대기 중이면 앞 작업 이름과 실행 시간이, 실행 중이면 경과 시간과 예상 총 시간(about N s in total)이 나온다. taking longer than usual은 예상 시간을 넘겼다는 뜻일 뿐이니 실패로 볼 필요는 없다.

![그림 17. Add phase 창에서 미량상 힌트 Trace Fe2O3 (R-3c)의 Add를 누른 직후(Task 41). 피팅 창 위쪽의 진행 막대.](images/quick-progress.png){height=120}

(1) Add phase…: 상 추가 창을 연다(그림 20).
(2) 진행 막대의 작업 이름(Adding Fe2O3)과 현재 단계(Refining).
(3) 경과 시간. 대기 중이면 대신 앞 작업 이름과 그 실행 시간.
(4) Cancel: 진행 중인 재정밀화 취소.

### 이 밖의 재정밀화

- Choose reference phases…: 이 작업에 저장된 참조 상 목록이 나오면(지금 피팅에 든 상은 In this fit 열에 Included) 넣을 상만 상마다 CIF 하나씩, 최대 20개까지 체크하고 Refine as new version을 누른다. 정밀화 조건은 이 창이 아니라 Parameters 패널에서 바꾼다. 의심스러운 상을 빼 보거나 같은 화합물의 다른 구조 모델로 바꿔 비교하는 데 알맞다.
- 배경: Parameters 패널의 Background에서 Auto, Polynomial(Background polynomial terms로 항 수 지정), Edit points…로 직접 찍은 배경 가운데 하나를 쓴다. 항 수를 늘리면 계산이 크게 느려지고 배경을 바꾼 버전의 Rwp는 같은 조건의 피팅끼리만 비교한다.
- Exclude 2θ intervals…(Refine 메뉴): 제외 구간을 바꿔 다시 정밀화한다.

![그림 18. 재정밀화가 끝나 열린 버전 v2(Fe2O3 추가, Quick check)(Task 41). 기준 피팅 v1 대비 변화를 보여 주는 태그.](images/version-delta.png){height=70}

(1) 표시할 피팅을 고르는 상자. 열려 있는 새 버전(v2 — Added Fe2O3 — Rwp 2.64 %).
(2) Quick check 버전이라 꺼진 Add phase…, Refine, Download this fit.
(3) Quick check 경고와 Refine all phases 버튼.
(4) "vs v1:"로 시작하는 줄. 기준 피팅 대비 Rwp, GOF, significant 미설명 피크 수, 상별 wt% 변화(좋아진 값은 초록, 나빠진 값은 주황).
(5) 이 버전의 종합 판정 등급. 버전마다 따로 판정.

### Versions 표

![그림 19. Versions 표(Task 41). v1 자동 분석, v3 Fe2O3 추가 후 전체 정밀화(채택), v4 Quick check. v4 행의 … 메뉴를 연 상태.](images/versions-panel.png){height=151}

(1) Versions 제목.
(2) 채택한 버전 표시(Version 칸의 빨간 Adopted). 버전 번호에 마우스를 올리면 만든 시각 표시.
(3) Origin: 버전을 만든 방법.
(4) Rwp (%), Phases, Unexplained: 버전별 적합도, 상 목록, 미설명 피크 수.
(5) Open: 피팅 창에서 이 버전 열기.
(6) Adopt: 이 버전 채택. 채택한 행에는 Adopted 표시와 Remove adoption 버튼.
(7) Refine all phases: Quick check 행에만 있는, 모든 상을 다시 정밀화하는 버튼.
(8) Quick check 태그.
(9) 행 끝 … 메뉴: Compare…, Report(PDF + Word, HTML), Export for…, Delete…. 쓸 수 없는 항목에는 Report (refine all phases first)처럼 괄호 안에 이유가 붙고 v1과 채택 중인 버전은 삭제할 수 없다(Delete (v1 cannot be deleted), Delete (remove the adoption first)).

- 행을 누르면 작업 페이지 그래프가 그 버전의 피팅으로 바뀐다. v1의 Label은 Automatic fit이며 Origin 값은 Automatic search(v1. 모드에 따라 Known-phase refinement, Selected-phase refinement, Reaction check), Added from peak hint, Added from peak search, Phase swapped(예전 작업), Phase removed, Background edited, Phases or controls chosen(Choose reference phases…), All phases refined, Structure refined, Le Bail fit, Baseline (current code) 중 하나다.

## 06 결과 다듬기 (상 추가)

![그림 20. Add phase 창(Task 41). 미설명 피크 두 개(33.44°, 35.89°)를 고르고 첫 힌트 Trace Fe2O3 (R-3c)의 반사 위치를 띄워 둔 상태.](images/add-phase-drawer.png){height=298}

(1) 고른 피크 위치(빨간 점선). 보라색 세로선은 Preview ticks로 띄운 후보의 반사 위치.
(2) Selected peaks: 고른 피크 칩(×로 하나씩 해제), Add phase for these peaks, Clear.
(3) Add a known phase: 화학식이나 COD 번호로 찾아 넣거나(Search) CIF를 올려 넣는다(Upload CIF and add…).
(4) Suggestions: 미량상 힌트 목록(Trace-phase check). 줄마다 Preview ticks와 Add 버튼.
(5) Clicked peaks …: 고른 피크 위치로 찾은 후보 목록.
(6) 후보 정보: 화학식, 공간군, 출처(This task, Library, COD), 일치 강도 태그, 그리고 "2/2 peaks, 0 of 6 strong lines absent"처럼 맞은 피크 수와 측정에 없는 강한 반사 수.
(7) Preview ticks / Hide ticks: 후보의 반사 위치를 그래프에 겹쳐 보기.
(8) Add: 이 후보를 넣고 재정밀화.

### Add phase 창 쓰기

피팅 창에서 Add phase…를 누르거나 그래프의 피크를 클릭하면 창이 오른쪽에 열리는데 피팅 창이 왼쪽으로 좁아지므로 그래프는 가려지지 않는다. Esc는 Add phase 창부터 닫는다.

- Add a known phase: 넣고 싶은 상을 알고 있으면 화학식(예: Fe2O3)이나 COD 번호로 참조 라이브러리와 COD 목록을 찾아 Add로 넣는다. Upload CIF and add…로 올린 CIF는 참조 라이브러리에 저장된 뒤 들어간다.
- + Elements(불순물 원소 추가): 처음 제출한 Elements 밖의 미량 불순물이 의심될 때 Add phase 창 안의 + Elements 버튼을 눌러 Add impurity elements 주기율표에서 의심 원소를 체크하면 미설명 피크 검색 범위를 즉시 넓힐 수 있다.

![그림 21. Add phase 창의 + Elements → Add impurity elements 주기율표. 기본 원소 외 불순물 원소(예: Al)를 추가해 검색.](images/add-phase-elements.png){height=215}
- Suggestions: 미량상 힌트가 한 줄씩 나오고 줄마다 Add가 붙는다. 여기서 추가한 버전은 Origin이 Added from peak hint로 표시된다(라벨 예: Added Fe2O3). 힌트도 자동 검색 결과도 없을 때는 No suggestions for this fit이 뜬다.
- Unexplained peaks …: 피팅 창을 열면 significant 미설명 피크 전체로 후보 검색이 자동으로 돈다. 쓸 만한 후보(Possible match)나 힌트가 있으면 Add phase… 버튼이 파란색으로 바뀌고 후보 개수 배지가 붙는다. 위쪽 5개만 보이며 나머지는 +N more를 누르면 펼쳐지고 Show fewer로 다시 접힌다. significant 피크가 없으면 이 목록은 표시되지 않는다.
- Clicked peaks …: 미설명 피크 표시(삼각형)나 관측점을 클릭하면 그 피크로 검색하고 Shift+클릭으로 피크를 더할 수 있다(최대 10개). 첫 검색은 15초까지 걸릴 수 있다.
- 이미 들어 있는 상에는 Add 대신 In this fit(지금 피팅) 또는 In vN(다른 버전, 누르면 그 버전이 열림)이 붙는다.
- 일치 강도: Strong match는 고른 피크를 거의 다 설명하고(점수 0.75 이상) 그 상의 강한 반사 중 측정에 없는 것이 15% 이하인 경우, Possible match는 점수가 0.5를 넘는 경우, Weak match는 일부 피크만 우연히 겹친 경우다.
- 자동 검색 목록에는 Strong이 붙지 않는다. significant 피크 1~2개는 모두, 3~4개는 2개, 5개 이상은 3개 이상을 설명하고 측정에 없는 강한 반사가 15% 이하일 때 Possible match로 표시한다.
- 상의 존재는 일치 태그 하나로 판정하지 말고 Preview ticks로 다른 반사 위치까지 확인한다. Add로 넣은 뒤 비교 창에서 Rwp가 뚜렷하게 내려가고 화학적으로도 타당할 때만 채택한다.
- 힌트와 검색이 보는 구조는 이 PC에 있는 것뿐이다(작업 후보, 입력 CIF, 참조 라이브러리, 로컬 COD 캐시). 그러니 실제 상이 여기에 없다면 CIF를 구해 입력 CIF나 참조 라이브러리로 추가한다.
- 후보에 로컬 CIF가 없거나 다른 재정밀화가 도는 중에는 Add가 꺼진다. 측정 범위 안의 반사가 600개를 넘는 후보에는 주황색 Slow 태그가 붙고 이런 후보를 넣으면 몇 분이 걸릴 수 있다.

### Quick check와 Refine all phases

Add phase 창에서는 기본으로 Full fit(전체 정밀화)을 실행하며 상단 전환 버튼으로 Quick check를 고를 수도 있다. Stage 버튼이나 Parameters 패널에서 여러 상 추가/제거를 모아 한꺼번에 정밀화할 수도 있다. Quick check는 기존 상의 격자, 피크 폭, 시료 변위를 고정한 채 새 상만 맞춰 2~5배 빠르게 가늠하는 모드다. Quick check 버전에서도 다른 상을 추가하거나 파라미터를 고쳐 바로 전체 정밀화를 실행할 수 있다(채택과 보고서/내보내기는 Refine all phases로 전체 정밀화한 뒤에 열린다).

### 상 제거와 대안 피팅 보기

피팅 창 Phases 탭에서 각 상의 … 메뉴를 연다.

- Refit without this phase…: 이 상만 빼고 다시 정밀화해 새 버전을 만든 뒤 비교 창을 연다. 상이 2개 이상일 때만 메뉴에 보인다.
- View C2 등(대안 피팅 번호): Ambiguous로 판정된 상의 대안 피팅에 저장해 둔 결과로 화면만 바꾼다. 새 버전은 만들지 않는다.

## 06 결과 다듬기 (구조 정밀화와 비교)

### 구조 정밀화(Structure…)

피팅 창 Refine 메뉴에서 Structure…를 누르면 오른쪽에 Refine structure 창이 열린다. 이 창에서는 한 상의 원자 위치, 열진동(B), 점유율을 풀어 새 버전으로 정밀화하는데 실험실 X선 데이터로 얻은 값은 참고값(indicative)이다.

1. Phase에서 상을 고른다. 쓸 수 없는 상은 (not available)과 그 이유가 함께 표시된다.
2. Sites 표에서 좌표를 풀 자리를 체크한다. 풀리는 좌표는 Wyckoff 위치가 허용하는 것(Free)뿐이고 시작값은 DB CIF 값이다.
3. Thermal displacement (B)에서 Fixed at 1.0 Å², Overall B (phase), Per-element B 중 하나를 고른다.
4. Occupancy에서는 필요할 때 Add constraint로 Site exchange(두 자리 원소 교환), Substitution(자리에 도펀트), Vacancy(자리 일부 빔) 제약을 더한다(최대 6개). 어느 자리든 점유율 합은 늘 1로 유지된다.
5. Parameters 줄에서 변수 수를 확인한 뒤 Refine as new version을 누른다.

- 정밀화할 상은 5 wt% 이상이면서 새로 추가한 상이 아니어야 하고 점유율은 10 wt% 이상인 상만 풀 수 있다. 또 기준 피팅이 Rwp 15% 이하, GOF 4 이하여야 하며 그 상의 격자가 먼저 정밀화되어 있어야 한다(고정이거나 한계에 닿으면 불가).
- 변수는 최대 12개까지 쓸 수 있고 반사 수의 1/5을 넘지 못한다. 수소 위치와 점유율, X선 산란이 비슷한 원소 쌍의 점유율은 풀 수 없다.
- 결과는 Origin이 Structure refined인 버전으로 저장되어 피팅 창 Structure 탭에서 볼 수 있고 보고서에는 Structure refinement (indicative) 소절이 추가된다.

![그림 22. Compare fits 창(Task 41). A는 자동 피팅 v1, B는 Fe2O3를 넣고 전체 정밀화한 v3. Rwp 차이가 0.01뿐이라 Similar fit 판정, B에서는 minor 미설명 피크 2개가 사라진 상태.](images/fit-compare.png){height=371}

(1) Fit A / Fit B 선택 상자. v1, 검색 피팅, 버전 가운데 하나 선택.
(2) 판정 태그(A fits better, B fits better, Similar fit). 괄호 안 값은 B - A의 Rwp 차이.
(3) Adopt B / View B: B 채택, B를 피팅 창에서 열기. 채택을 그대로 두려면 창 닫기.
(4) 지표 표: Rwp, GOF, 상별 wt%, Mass balance(점검이 있을 때만), Unexplained peaks, Cautions.
(5) 관측점과 두 계산 패턴. A는 파란 실선, B는 주황 점선.
(6) 두 피팅의 관측-계산 잔차.
(7) Largest differences: 두 계산 패턴의 차이가 가장 큰 2θ 위치. 누르면 그 구간으로 확대, 그래프에는 노란 띠로 표시.

### 두 피팅 비교

- Fits 표 제목 옆 Compare fits(A는 채택한 피팅 또는 v1, B는 보고 있는 피팅 또는 다음 피팅), 피팅 창의 Compare…, Versions 표 … 메뉴의 Compare…에서 열 수 있다. Choose reference phases…와 Refit without this phase… 뒤에는 자동으로 열린다.
- 비교는 같은 작업의 두 피팅끼리만 된다. 다른 시료와 견주려면 Results의 Compare patterns (n)을 쓴다. 창을 닫아도 B 버전은 Versions 표에 그대로 남는다.
- 노란 띠로 알 수 있는 것은 두 모델이 갈리는 구간까지이고 어느 쪽이 맞는지는 띠만으로 알 수 없다. Rwp 하나에 기대기보다 잔차, 화학 조성, 물리적 타당성을 함께 본다.

## 07 특수 기능

### Known-phase refinement 세부 규칙

적은 화학식(최대 12개, 같은 화학식은 한 번만 센다)마다 결과가 하나씩 정해지고 피팅에 넣는 구조는 화학식과 공간군마다 하나다. 공간군이 다른 같은 화학식의 구조(다형체, 예: 아나타제와 루틸 TiO2)는 함께 들어갈 수 있고 결과에서는 한 화학식 아래 중량이 합산된다. 공간군까지 같은 기록은 가장 나은 하나만 남긴다. 상이 피팅에 남으려면 significant 또는 minor 미설명 피크를 설명해야 한다. 판정은 다음 두 단계를 거친다.

1. 빼 보기: 5 wt% 미만인 상을 가벼운 것부터 하나씩 빼고 다시 피팅해서 미설명 피크가 늘지 않으면 그 상을 뺀다. 업로드한 CIF 구조와 마지막 남은 상은 빼지 않는다.
2. 더해 보기: 검색 결과에 없는 화학식은 그 화학식의 가장 나은 구조를 더해 시험 피팅하고 미설명 피크가 줄 때만 남긴다. 1단계에서 뺀 화학식은 다시 시도하지 않는다. 현재 피팅에 significant 또는 minor 미설명 피크가 하나도 없으면 줄어들 피크가 없으므로 시험 피팅을 하지 않고 남은 화학식을 바로 not detected로 처리한다.

<!-- widths: 190,297 -->
| 결과 줄 | 뜻 |
| --- | --- |
| not detected (a trial fit gave X wt% but explained no additional peak) | 더해 본 시험 피팅에서 새로 설명되는 피크가 없어 넣지 않았다 |
| not detected (refined to X wt%, but removing it left no additional peak unexplained) | 피팅에 들어 있었지만 빼도 미설명 피크가 늘지 않아 뺐다 |
| not detected (the fit leaves no unexplained peak for it to explain) | 현재 피팅에 significant 또는 minor 미설명 피크가 없어 시험 피팅을 하지 않았다 |
| not detected (a trial fit with it failed) | 시험 피팅이 수렴하지 않았다 |
| not detected (refined to X wt%, removed) | 정밀화했지만 최종 피팅에서 빠졌다 |
| not detected (no phase combination fitted the pattern) | 패턴에 맞는 상 조합을 검색에서 하나도 찾지 못했다 |
| not checked (the time limit was reached) | 분석 시간 제한에 걸려 확인하지 못했다 |
| no reference structure found (enable Materials Project or add a CIF) | 켜 둔 DB에 구조가 없다. 이때 전체 등급은 최소 Check recommended이고 이 문장은 판정 사유에 늘 들어간다 |

- 검출 한계는 숫자로 제시하지 않는다.
- 같은 화학식의 구조 하나를 빼 보기로 뺐지만 다른 구조가 남으면 그 화학식은 계속 refined이고, 뺀 구조는 검색 요약의 "phase(s) dropped" 목록에 중량과 함께 나온다.
- 적은 화학식 모두에서 구조를 찾지 못하면 작업이 실패하며 실패 메시지에 해당 화학식이 표시된다.
- 올리거나 라이브러리에서 고른 CIF의 화학식이 적은 화학식과 같으면 그 CIF를 해당 화학식의 구조로 쓴다. 이때는 COD나 MP에서 다시 찾지 않고 결과에도 한 줄만 나온다.
- COD에 구조가 없는 화학식은 MP API 키가 있을 때 Materials Project에서 자동으로 가져온다. 이 동작은 그 실행에만 적용되므로 MP 스위치와 저장된 설정은 바뀌지 않는다. COD에 구조가 있는 화학식이라면 MP 구조를 쓰지 않는다.

### 상 구성 재사용

작업 페이지 제목 줄 More actions 메뉴에서 Apply phase set to files…를 누르면 Known-phase refinement로 고정된 Submit 화면이 열리는데 화학식 칸 대신 Phases from Task N: 화학식(공간군) 목록이 보인다.

- 채택한 결과가 있으면 그 상을, 없으면 자동 피팅의 상을 쓴다.
- DB를 다시 찾지 않고 그 결과의 구조 그대로 모든 파일을 정밀화하므로 온도별/배치별 격자상수와 크기 추세가 서로 다른 참조 구조에서 나오는 일이 없다.
- Apply phase set to series…를 고르면 같은 상 구성으로 시리즈를 실행한다.
- 일반 입력으로 돌아가려면 Enter formulas instead를 누른다.
- 새 작업에는 어느 작업에서 가져왔는지(phase set from Task N)가 기록되므로 다시 실행해도 저장된 구조를 그대로 쓴다. 저장된 구조를 유지한 채 제출하면 서버는 입력한 화학식을 무시하고 저장된 집합과 다르면 제출 직후 경고를 띄운다.

### 여러 파일과 시리즈 분석

XRD pattern 칸에 파일 2~50개를 한꺼번에 끌어 놓으면 Files 표에 파일마다 이름 속 원소와 2θ 범위가 나온다. 각 파일은 자기 이름의 원소로 실행되고(Run 카드의 Elements: From each file name) Chemistry에 원소를 따로 적었다면 Use elements from each file name으로 둘 중 하나를 고른다.

- Search-match에서는 Identify all (N)이 파일마다 검색-매칭 결과를 작업으로 저장한다. 끝난 행을 체크하고 Verify selected with Rietveld를 누르면 Known-phase refinement로 검증한다.
- Rietveld 모드에서는 Run analysis (N files)가 파일마다 작업을 하나씩 만든다.

온도별, 시간별, 조성별처럼 한 조건만 바꿔 측정한 패턴이면 시리즈로 실행해 추세를 본다.

1. 파일을 2개 이상 올린 뒤 Group as series를 켠다. 장비와 파장은 첫 파일 기준으로 모든 파일에 같게 쓰이므로 측정 조건이 같아야 한다.
2. Series name은 파일 이름에서 채워지며 고칠 수 있다.
3. Files 표의 Order와 Variable 열에서 파일 이름으로 읽어 낸 변수(예: 300 °C)와 순서를 확인한다. 변수는 모든 이름의 같은 자리에 단위와 함께 있는 숫자이고 순서와 그래프 축에만 쓰인다.
4. Run series (N files)를 누르면 각 파일이 같은 설정의 독립 작업으로 처리된다. Rietveld 모드에서 Sequential refinement를 켜면 각 패턴이 앞 패턴의 정밀화된 상에서 시작한다.

상단 Series 메뉴의 목록은 Series name 칸으로 검색 및 정렬할 수 있다. 시리즈를 열면 Tasks, Stacked patterns(Tasks/Phases 전체 선택/해제와 Apply/Reset range 버튼 지원), Trends(점을 누르면 해당 작업으로 이동) 탭이 순서대로 나오며 더보기 메뉴(…)에서 진행 중 작업 중단, 실패 재시도, 시리즈 삭제를 바로 실행할 수 있다. 추세 그래프는 완료된 작업이 2개 이상일 때부터 그려진다.

- Phase fractions: 상별 wt%와 오차막대
- Lattice parameters: 격자 변화
- Fit quality: 시료별 Rwp(GOF는 마우스를 올리면 보인다)
- Download → Results table (CSV)로 표를, Stacked patterns figure…로 겹친 패턴 그림을 저장하고 Compare patterns로 패턴을 겹쳐 본다.

## 08 실전 워크플로우

앞 장(2~7장)의 기능을 실제 연구실 시료 분석 순서로 묶은 안내다. 상황에 맞는 워크플로우를 골라 따라가면 처음부터 보고서와 논문 그림까지 막힘없이 마칠 수 있다.

<!-- widths: 155,332 -->
| 상황 | 앱 실행 순서 |
| --- | --- |
| 처음 설치한 PC / 새 장비 | Settings → Structure library…, MP 키 등록, Instrument profile 선택(또는 등록과 교정) |
| 미지 또는 반미지 단일 시료 | Submit(Search-match) → 피크 확인 → Refine with Rietveld (n) → Adopt → Lab notes |
| 구성 상을 이미 아는 시료 | Submit(Known-phase refinement 또는 Reaction check) → Results → Adopt |
| 미설명 피크 / 불순물 의심 | Search unexplained peaks → Add phase…(+ Elements, CIF) → Compare… → Adopt B |
| 온도, 시간, 조성 시리즈 | Submit(다중 파일 → Group as series → Sequential refinement) → Series(Trends, CSV) |
| 터미널 자동화 / 폴더 감시 | 별도 문서 cli-manual-ko.pdf(xrd config, xrd batch, xrd watch) 참고 |

### 워크플로우 1: 최초 1회 준비와 기본 장비 조건 유지

1. DARA 앱(또는 START.cmd)을 열어 http://localhost:8898 접속을 확인한다.
2. Settings → Structure library…에서 오프라인 스타터 팩을 확인한다. MP 계산 구조를 쓰려면 Settings → Materials Project API key…에 키를 저장하고 MP key valid를 확인한다(COD만 써도 된다).
3. Submit에서 자주 쓰는 Instrument profile과 Radiation을 고른다. 맞는 항목이 없으면 Register profile…로 등록하고, 필요 시 표준시료(Si, LaB6)로 Calibrate profile…을 진행한다(10장).
4. 첫 분석을 제출하면 같은 브라우저에 사용자 이름, 모드, DB, 장비, 파장, 정밀화 조건이 기억된다(Saved defaults active). 초기화는 Run 카드 아래 Reset이다.

### 워크플로우 2: 단일 시료 표준 분석(빠른 상 동정 → Rietveld 정량)

1. Submit의 XRD pattern에 측정 파일을 올리고 메타데이터로 읽힌 장비, 파장과 파일 이름의 Elements, 화학식이 시료와 맞는지 확인한다.
2. Search-match 모드로 Run search-match를 누르고 Measured, Residual, 반사선 위치를 살핀다. 필요하면 Bg: Auto나 Try cell shift(0.01% 단위)로 후보를 점검한다.
3. 타당하면 Refine with Rietveld (n)으로 정량 작업을 시작한다. 피팅 없이 기록만 남길 때는 Save identification을 누른다.
4. Results에서 작업이 끝나면 종합 판정, Rwp, GOF, specimen displacement, Phases 표의 wt%와 상별 판정(Confident, Ambiguous, Weak evidence)을 확인한다.
5. Adopt(예: Adopt v1)로 확정하고 페이지 끝 Lab notes에 판단 근거를 적은 뒤 Save notes를 누른다.

## 08 실전 워크플로우 (보정, 시리즈, 보고서)

### 워크플로우 3: 미설명 피크와 불순물 상 보정(재정밀화와 비교)

1. 종합 판정에 significant 미설명 피크가 뜨면 Search unexplained peaks를 누른다(직접 열 때는 Open fit workspace → Add phase…).
2. Add phase… 창에서 Suggestions(미량상 힌트)와 Unexplained peaks … 후보마다 Preview ticks를 눌러 측정 피크와 겹쳐 본다. 특정 피크를 직접 찾으려면 그래프의 피크를 클릭(Shift+클릭으로 복수 선택)한다.
3. 처음 넣은 Elements 밖에 불순물이 있을 것 같다면 창 안의 + Elements(Add impurity elements 주기율표)를 눌러 의심 원소를 추가해 다시 검색한다. 로컬 DB에 없는 상이라면 Upload CIF and add…로 참조 CIF를 직접 넣는다.
4. 후보 줄의 Add를 눌러 새 버전을 만든다. 빠르게 가늠할 때는 Quick check로 돌린 뒤, 채택과 보고서 내보내기 전에 반드시 Refine all phases로 전체 정밀화 버전을 생성한다.
5. 자동으로 열리는 Compare…(Compare fits) 창에서 Rwp, GOF, Unexplained peaks, Largest differences 노란 띠를 기존 버전과 나란히 비교한다. 잔차가 뚜렷하게 줄고 화학적으로도 타당할 때만 Adopt B를 누른다.

### 워크플로우 4: 다중 시료와 열처리 및 조성 시리즈 일괄 분석

1. Submit 화면의 XRD pattern에 패턴 파일 2~50개를 한꺼번에 끌어 놓고 Files 표에서 파일별 원소와 2θ 범위를 확인한다.
2. 같은 장비와 파장으로 온도, 시간, 조성만 바꿔 측정한 묶음이라면 Group as series를 켜고 Series name과 Order, Variable 열의 정렬 순서를 맞춘다.
3. Rietveld 모드에서 Sequential refinement를 켜고 Run series (N files)를 누르면 앞 패턴의 정밀화 상을 다음 패턴의 시드로 이어서 분석한다. 이미 끝난 기준 작업과 똑같은 상과 DB 구조로 여러 파일을 맞추려면 해당 작업의 More actions 메뉴에서 Apply phase set to files… 또는 Apply phase set to series…를 쓴다.
4. 상단 Series 메뉴에서 시리즈를 열어 Tasks 진행 상태, Stacked patterns(패턴 겹쳐 보기), Trends(상 분율, 격자상수, Rwp 추세) 탭을 차례로 점검한다.
5. 추세 그래프에서 튀는 시료 점을 눌러 바로 작업 페이지로 이동해 보정(워크플로우 3)한 뒤, Download → Results table (CSV)와 Stacked patterns figure…로 결과를 정리한다.

### 워크플로우 5: 논문용 그림 편집과 보고서 및 외부 툴 내보내기

1. 채택한 버전이 화면에 표시된 상태에서 제목 줄 Download → Figure…를 연다.
2. 편집 도구로 Select / Move(범례와 hkl 라벨 드래그), Add hkl(특정 피크 밀러 지수 추가), Add text(주석 상자 추가)를 사용하고 오른쪽 패널에서 Phase names, Legend, Axis labels, 2θ range, Width(85 / 170 mm), Format(PNG 300/600 DPI, SVG, PDF)을 맞춘 뒤 Download를 누른다.
3. 보고서는 Download → Report → PDF + Word(또는 Report → HTML)로 내려받는다. 저장하지 않은 Lab notes는 자동으로 반영되며 Quick check 버전은 Refine all phases 완료 후 받을 수 있다.
4. 다른 프로그램에서 추가 정밀화가 필요하면 Download → Export for…(Profex, TOPAS, GSAS-II, HighScore)로 파일을 받고, 여러 피팅 수치를 비교할 때는 All fits table (CSV)를 내려받는다.

> 터미널 자동화나 장비 PC 드롭 폴더 무인 감시(xrd config, xrd batch, xrd watch) 워크플로우는 별도 매뉴얼 cli-manual-ko.pdf를 참고한다.

## 09 문제 해결

![그림 23. 실패 작업(Task 16, 피크 찾기 시간 초과) 페이지(위)와 Results 목록의 Failed 행(아래). 점선은 서로 다른 화면의 경계.](images/retry.png){height=167}

(1) 실패 원인 요약과 조치 힌트.
(2) Technical details: 오류 전체 기록 펼치기.
(3) Rerun…: 원래 패턴과 조건을 채운 Submit 화면 열기. 자동 조치가 있는 원인이면 옆에 Retry with …(예: Retry with longer time limits) 버튼, 일시적인 오류면 Retry (same settings)와 Rerun… 버튼.
(4) Results 목록의 Failed 태그.
(5) 태그에 마우스를 올리면 뜨는 원인 요약.
(6) 행 끝 … 버튼.
(7) More actions 메뉴: Rerun…, Delete…. 자동 조치가 있는 원인이면 작업 페이지와 같은 Retry with …(예: Retry with longer time limits), 일시적인 오류면 Retry (same settings)도 추가.

### 실패 작업 재시도

작업 페이지나 Results 목록 행 메뉴에서 Retry with …를 누르면 바뀔 설정이 먼저 표시되고 Retry로 확정하면 새 작업이 생기며 실패한 작업은 그대로 남는다. 자동 조치가 없는 원인이라면 Rerun…에서 값을 고쳐 다시 제출한다.

<!-- widths: 150,337 -->
| 원인 | 자동 조치 |
| --- | --- |
| 계산 시간 초과 | 선별 시간 제한 2배, Maximum analysis time 1.5배 |
| MP 키 문제, 네트워크 오류 | MP 끄기 |
| 메모리 부족 | Candidate pre-filter 켜기, MP 구조 수 최대 50 |
| 후보 구조 없음 | COD 켜기, MP 구조 수 늘리기 |
| 모든 후보 최종 정밀화 실패 | 격자 변화 3% 제한 |
| Peak detection timed out, No diffraction peaks detected, Refinement failed, Parallel worker (Ray) startup failed | 자동 조치 없음. 2θ 범위를 좁히거나 잡음 구간을 빼고 다시 제출한다 |

### 자주 겪는 상황

<!-- widths: 140,347 -->
| 상황 | 확인과 대처 |
| --- | --- |
| 첫 실행이 실패할 때 | 인터넷과 프록시를 확인한 뒤 START.cmd를 다시 실행한다. 이미 받은 파일은 다시 쓰인다. 원인은 START 창의 마지막 메시지와 artifacts\launcher\setup-*.log에서 찾을 수 있다. |
| 폴더를 옮긴 뒤 실행되지 않을 때 | START가 알아서 다시 구성하고 그래도 안 되면 START.cmd -Reinstall을 실행하거나 .venv 폴더를 지운 뒤 다시 실행한다. |
| MP key rejected / not configured | 10장 MP 키 바꾸기를 따른다. 급하면 MP를 끄고 COD와 CIF로 분석하면 된다. |
| 서버가 혼자 꺼질 때 | 창을 모두 닫으면 꺼지게 되어 있는 정상 동작이다(1장 종료). 열려 있던 화면에는 "The DARA server did not answer."로 시작하는 문구가 뜬다. START.cmd로 다시 실행하고 "Unexpected shutdown of the worker process"가 뜬 작업은 다시 제출한다. |
| 웹 화면이 열리지 않을 때 | http://localhost:8898을 직접 입력해 보고 회사 프록시가 로컬 주소를 가로채지 않는지도 확인한다. |
| 분석이 너무 느릴 때 | 1.3.23부터 CPU 코어 수와 실시간 여유 자원에 맞춰 자동 병렬 처리된다. 오프라인 스타터 구조 라이브러리를 받아 두고(10장), 전구체를 알면 Reaction check를 쓰거나 Candidate pre-filter 켜기, MP 구조 수 줄이기, 2θ 범위 좁히기 순서로 조정한다. |
| Database network error, CERTIFICATE_VERIFY_FAILED | 인터넷/프록시부터 확인한다. 기관망이 HTTPS를 검사하는 환경이면 START.cmd를 다시 실행할 때 인증서 묶음이 자동으로 만들어진다. 그래도 계속 실패하면 CIF를 직접 올려 분석한다. |
| No candidate structures found | 원소 목록과 COD/MP 스위치를 다시 확인하고 그래도 후보가 없으면 참조 CIF를 올린다. |
| Refinement failed (exit code …) | 흔한 원인은 이상한 CIF나 프로파일/파장 불일치이므로 의심 CIF를 빼고 장비 프로파일을 다시 확인한다. |
| Parallel worker (Ray) startup failed | 1.3.23 기본 실행은 Ray 없이 로컬 스레드 풀을 쓴다. 구버전이나 Ray가 활성화된 환경에서 이 오류가 나면 다른 DARA 창을 닫거나 PC를 재시작한다. |
| 질량 균형 경고가 뜰 때 | 5장 질량 균형 점검 읽기와 편차의 원인을 참고한다. |
| 보고서 ZIP에 PDF 대신 HTML이 있을 때 | PC에 Edge나 Chrome이 없어 PDF로 인쇄하지 못한 경우이므로 HTML을 브라우저로 열어 PDF로 저장한다. |
| 재정밀화가 오래 걸리거나 실패할 때 | 재정밀화와 최종 정밀화는 CPU 코어를 여러 개 쓰므로 다른 무거운 프로그램을 닫으면 빨라진다. 배경 항 수를 Auto로 되돌리거나 불필요한 상을 빼 본다. 다른 재정밀화가 도는 동안에는 버튼이 꺼져 있으니 기다리거나 Cancel한다. |
| Adopt, 보고서, Add phase…가 꺼져 있을 때 | Quick check 버전이라서 그렇다. Refine all phases로 전체 정밀화 버전을 만든 뒤 그 버전으로 진행한다(6장). |
| 재정밀화를 눌렀는데 바로 끝날 때 | 같은 조건의 버전이 이미 있으면 그 버전을 바로 연다("Identical to vN; opened existing version."). 조건을 바꾸지 않았다면 정상이다. |
| 피팅이 나쁠 때 | 파장, 장비 프로파일, 원소 목록, 후보 CIF, 분석 범위 순서로 확인한다. Rwp를 낮추려고 중요한 피크를 제외 구간으로 지우면 안 된다. |

## 10 부록

### MP API 키 받기

MP API 키는 무료이며 가입하면 자동으로 만들어진다.

1. 브라우저로 [https://materialsproject.org](https://materialsproject.org/)에 접속한다. 처음에는 사람 확인(Cloudflare) 화면이 잠깐 나올 수 있다.
2. 오른쪽 위 로그인 메뉴에서 가입하거나 로그인하는데 이메일과 연동 계정 중 편한 쪽을 고르면 된다.
3. 로그인한 상태에서 위쪽 메뉴의 API를 누른다(주소 [https://next-gen.materialsproject.org/api](https://next-gen.materialsproject.org/api)).
4. API Key 항목의 "Your API Key" 상자에 나온 문자열 전체를 앞뒤 공백 없이 그대로 복사한다.
5. START.cmd 첫 실행 때 뜨는 입력 창(그림 1)에 붙여 넣는다.

- 키는 비밀번호처럼 다뤄야 하므로 공개 문서, 메신저, Git에 올리면 안 된다.
- 키가 새어 나갔다면 같은 페이지 아래 dashboard 링크에서 새 키를 받고 예전 키는 폐기한다.

### MP 키 바꾸기 및 나중에 넣기

키를 잘못 넣었거나 새로 받았거나 처음에 Skip for now를 눌렀다면 앱 오른쪽 위 Settings → Materials Project API key…(또는 Submit 카드의 Set key…)에서 바로 키를 입력, 검증, 저장할 수 있다.

- DARA를 재시작하지 않아도 다음 정밀화부터 새 키가 바로 적용된다.
- 명령 창 방식으로 바꾸려면 설치형 앱은 "<설치 폴더>\DARA.exe" --set-api-key, START.cmd 방식은 START.cmd -SetApiKey를 사용한다.

### 장비 프로파일 등록

Instrument profile 목록에 실제 장비, 검출기, 슬릿 조건에 맞는 항목이 없을 때만 등록한다. Submit 화면에서 Register profile…을 누른 뒤 두 방법 중 하나를 고른다.

- Instrument setup: 장비 사양서 값(고니오미터 반경, 발산 슬릿 고정 각도 또는 자동 조사 길이, 솔러 각도, 빔 마스크, 산란방지 슬릿, 시료 직경, 검출기 종류와 크기, 단색화기)을 mm와 ° 단위 그대로 입력한다. Bruker 솔러 슬릿을 쓴다면 Bruker Soller slits를 체크한다. 그러면 DARA가 BGMN(GEOMET, MAKEGEQ)으로 .geq를 계산해 등록하는데 최대 10분 정도 걸린다.
- Upload GEQ file: 장비 담당자에게 받은 .geq(대응 .ger 포함)를 올린다. .xrdml 측정 파일은 확장자만 바꿔서는 .geq가 되지 않는다.

등록한 프로파일은 교정을 거친 것이 아니므로 결정 크기나 변형률을 믿기 전에 표준시료(Si, LaB6)를 피팅해 확인한다. 목록에는 표준시료 검증 여부(operator verified / unverified)도 함께 표시된다.

### 표준시료로 프로파일 교정

Instrument setup으로 만든 프로파일이나 기본 템플릿처럼 장비 설정 파일(.sav)이 있는 프로파일은 표준시료 측정 패턴으로 교정할 수 있다. 업로드한 .geq 프로파일에는 .sav가 없어서 교정할 수 없다.

1. Instrument profile에서 교정할 프로파일을 고르고 Register profile… 옆의 Calibrate profile…을 누른다. 실험실 Bragg-Brentano 프로파일만 교정할 수 있다.
2. Standard(LaB6, Si, Al2O3 corundum)와 Radiation을 고르고 Measured standard pattern에 같은 장비/슬릿 조건으로 측정한 표준시료 패턴 파일을 올린 뒤 Start calibration을 누른다. 파일 형식은 Submit과 같다.
3. DARA는 표준시료를 정밀화하며 검출기 폭(DetW)과 축 방향 솔러 슬릿 값을 맞춘다. 프로파일을 여러 번 다시 계산하므로(한 번에 몇 분 이상) 오래 걸리고 진행 막대가 나오며 창을 닫아도 서버에서 계속 진행된다.
4. 끝나면 DetW(솔러 슬릿을 바꿨으면 그 배율도)와 Rwp의 교정 전후 값, 겉보기 결정 크기(Apparent crystallite size)가 표시된다. 결과는 "<원래 이름>, calibrated (LaB6, 2026-12-15 14:30)" 같은 이름의 새 프로파일로 저장되고 원래 프로파일은 그대로 남는다. 품질 점검을 모두 통과하면 새 프로파일이 바로 선택되고(Saved and selected) 하나라도 걸리면 저장만 되며(Saved, not selected) 걸린 점검이 목록으로 나온다.

표준시료의 겉보기 결정 크기는 커야 정상이다. 값이 작게 나오면 장비 기인 폭 넓어짐이 아직 프로파일에 다 들어가지 않았다는 뜻이므로 장비 설정값을 다시 확인한다. 교정된 프로파일로 분석하면 보고서의 Methods 문단에 어떤 표준시료로 DetW를 맞췄는지 함께 적힌다. 서버를 다시 시작하면 진행 중이던 교정은 사라진다.

### 참조 CIF 구하기

[COD](https://www.crystallography.net/cod/)나 논문 보충자료에서 구하고 이용권이 있다면 ICSD에서도 받을 수 있다. 쓰기 전에 원소, 공간군, 출처를 확인한다. 검색 결과 HTML을 .cif로 이름만 바꾼 파일은 읽히지 않는다.

### 오프라인 구조 라이브러리(Structure library…)

오른쪽 위 Settings → Structure library…에서 참조 구조를 미리 받아 두면 인터넷이 없는 환경에서도 작동하고 Search-match 속도가 빨라진다.

![그림 24. Settings → Structure library 창. Elements & oxides (starter), Recommended 팩, Custom elements.](images/settings-library.png){height=215}

- **Elements & oxides (starter)**: 97개 원소의 순원소, 이원 산화물, 수산화물, 탄산염(COD 1,310개 구조, MP 키 불필요).
- **Recommended**: 자주 쓰는 68개 원소계의 COD+MP 추천 라이브러리(전체 다운로드 시 수 GB와 시간 소요).
- **Custom elements**: 연구 대상 원소(예: Li Co Ni Mn O)만 입력해 Estimate로 용량을 확인한 뒤 Download할 수 있다.

### 업데이트

- **설치형 앱(DARA.exe) 원클릭 업데이트 (권장)**: 오른쪽 위 Settings → Update app(새 버전이 있으면 상단에 Update available 배지 표시)을 누르면 Update DARA 창이 열린다. Update now를 누르면 새 인스톨러를 받아 SHA-256 해시를 검증한 뒤 앱을 닫고 자동 재설치한다(분석 결과, 구조 라이브러리, 설정은 그대로 유지).
- **소스 체크아웃(START.cmd / UPDATE.cmd)**: Git 없이 바뀐 파일만 해시 검증 후 교체한다. START.cmd 실행 시 GitHub 최신 버전을 확인해 "Update now? [Y/n]"을 묻고, 업데이트만 하려면 DARA 폴더의 UPDATE.cmd를 더블클릭한다. .venv, tools, MP 키, 분석 결과 DB는 건드리지 않으며 인터넷이 없으면 확인을 건너뛴다.

UPDATE.cmd가 없는 예전 설치본이라면 처음 한 번만 직접 받아야 한다. 저장소 페이지에서 UPDATE.cmd를 열고 오른쪽 위 다운로드 버튼(Download raw file)으로 받은 뒤, 지금 쓰는 DARA 폴더(START.cmd가 있는 곳)에 넣고 더블클릭한다. 그다음부터는 START.cmd만 실행해도 새 버전을 확인한다.

### 터미널 CLI(xrd) 안내

설치형 앱은 xrd 단축어를 PATH에 자동 등록한다. 새 터미널 창에서 xrd --help로 서버 기동(xrd server), 기본 장비명 영구 저장(xrd config), 오프라인 프로파일 조회(xrd profiles), 일괄 분석(xrd batch), 드롭 폴더 자동 감시(xrd watch)를 쓸 수 있다. 전체 명령어와 실전 파이프라인은 별도 문서 cli-manual-ko.pdf를 참고한다.

### START 선택 스위치

| 스위치 | 동작 |
| --- | --- |
| -Reinstall | .venv 재설치 |
| -Offline | 네트워크를 쓰지 않음 |
| -SetupOnly | 설치만 하고 서버는 켜지 않음 |
| -NoBrowser | 브라우저를 열지 않음 |
| -SkipApiKeySetup | MP 키 입력 창 생략 |
| -SetApiKey | MP 키 입력 창 다시 열기 |
| -NoUpdateCheck | 새 버전 확인 생략 |

### 폴더 안내

- 설치형 앱 본체: %LOCALAPPDATA%\Programs\DARA (실행 파일 DARA.exe, 터미널 단축어 bin\xrd.cmd).
- 오프라인 구조 라이브러리 캐시 및 CLI 기본값(cli-defaults.json): %USERPROFILE%\.dara.
- 분석 데이터와 작업 체크포인트: %USERPROFILE%\.dara-server (백업하려면 서버를 끈 뒤 이 폴더를 복사).
- 소스 체크아웃 방식에서는 src, scripts, pyproject.toml을 지우거나 옮기면 안 된다(tools와 .venv는 첫 실행 때 생성).
