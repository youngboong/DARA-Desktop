# AUTRIX XRD 자율 실험(SDL) CLI 매뉴얼

> 기준 버전: AUTRIX Desktop **1.3.30** | 기본 단축어: **`xrd`** (또는 `autrix`) | 기본 서버: **`http://127.0.0.1:8898`**  
> 웹 UI 조작 설명서는 [manual-ko.pdf](../manual-ko.pdf)를 참고하세요.

자율 실험(Self-Driving Lab) 운영에 꼭 필요한 **`xrd` 핵심 명령어 10개**와 자동 판정 규약(`Exit Code`, `summary.json`, `recipe.yaml`)만 정리했습니다.

---

## 01. 초기 준비 (1회 설정)

1. **`xrd` 단축어 확인**: 설치형 앱(`AUTRIX-Setup-1.3.30.exe`)은 `Add the 'xrd' command-line shortcut to PATH`가 기본 체크되어 있습니다. **새 터미널 창**에서 확인하세요.
2. **서버 기동**: `AUTRIX.exe`를 켜 두거나 별도 터미널에서 `xrd server`를 실행합니다. (`xrd profiles`와 `xrd config`는 서버 없이도 동작합니다.)
3. **장비 기본값 1회 저장**: 긴 프로파일 이름, 파장, `--cod-only`, 사용자 이름을 한 번 저장하면 이후 모든 명령에서 생략됩니다.

```powershell
# 1) 단축어 등록 확인
where.exe xrd
xrd --help

# (미등록 시 1회 수동 등록 후 새 터미널 열기)
$bin = "$env:LOCALAPPDATA\Programs\AUTRIX\bin"
[Environment]::SetEnvironmentVariable('Path', ([Environment]::GetEnvironmentVariable('Path', 'User').TrimEnd(';') + ';' + $bin), 'User')

# 2) 장비 프로파일 확인 및 기본값 영구 저장 (오프라인 가능)
xrd profiles
xrd config set --profile Aeris-fds-Pixcel1d-Medipix3 --wavelength Cu --cod-only --user lab
xrd config show

# 3) 서버 기동 및 생존 확인 (터미널 A에서 xrd server 실행, 또는 AUTRIX.exe 실행)
xrd server
# 터미널 B:
xrd health
```

> 기본값 우선순위: **명시 CLI 옵션** > **`--recipe <파일>`** > **`xrd config` 저장값** > 내장 기본값.  
> 설정 초기화는 `xrd config unset <키>` 또는 `xrd config reset`, 저장 경로는 `%USERPROFILE%\.dara\cli-defaults.json`입니다.

---

## 02. 자율 실험 핵심 명령어

### 핵심 명령 10개

| 구분 | 명령어 | 역할 |
| --- | --- | --- |
| 준비 | `xrd server` | 웹/API 서버 상주 실행 (`127.0.0.1:8898`, `Ctrl+C`까지 유지) |
| 준비 | `xrd health` | 서버 및 워커 정상 응답 확인 |
| 준비 | `xrd profiles` | 사용 가능한 장비 프로파일 목록 조회 (오프라인 자동 지원) |
| 준비 | `xrd config` | 장비명, 파장, `--cod-only` 등 기본 옵션 영구 저장 (`show`, `set`, `unset`, `reset`) |
| 분석 | `xrd run <파일>` | 단일 시료 Rietveld 정밀화 (정량 `wt%`, 순도 판정) |
| 분석 | `xrd identify <파일>` | 단일 시료 빠른 상 동정 (`--escalate` 시 필요하면 Rietveld 자동 전환) |
| 분석 | `xrd batch <경로/글롭>` | 다중 시료 트레이 일괄 분석 및 순차(`--sequential`) 시리즈 |
| 분석 | `xrd watch <폴더>` | 장비 드롭 폴더 자동 감시, 안정화 후 무인 제출 및 폴더 분리 |
| 제어 | `xrd status <ID>` | 진행 중/완료 작업 요약 조회 (`--wait` 또는 `--external-id`) |
| 제어 | `xrd cancel <ID>` | 대기 또는 실행 중인 작업 취소 |

### 자주 쓰는 필수 옵션

| 옵션 | 대상 | 설명 |
| --- | --- | --- |
| `--elements "Bi,O,V"` | `run`, `identify`, `batch`, `watch` | 탐색 원소 목록 (쉼표 구분) |
| `--must "O"` | `run`, `identify`, `batch`, `watch` | 필수 포함 원소 (미지 시료/불순물 제어) |
| `--precursors "Bi2O3,V2O5"` | `run`, `identify`, `batch`, `watch` | 전구체/예상 화학식 |
| `--recipe recipe.yaml` | `run`, `identify`, `batch`, `watch` | 공통 조건 YAML/JSON 레시피 파일 |
| `--target "VBiO4"` / `--purity 85` | `run`, `identify`, `batch`, `watch` | 목표 상 및 최소 순도 기준 (`wt%`) |
| `--auto-adopt` | `run`, `identify`, `batch`, `watch` | `high` 판정 결과 자동 채택 |
| `--profile <이름>` / `--wavelength Cu` | `run`, `identify`, `batch`, `watch` | 장비 프로파일 / 선원(`Cu`,`Co`,`Cr`,`Fe`,`Mo` 또는 nm) |
| `--cod-only` | `run`, `identify`, `batch`, `watch` | Materials Project 제외 (오프라인 및 `MP_API_KEY` 없는 PC) |
| `--excluded "28-29.5,43-45"` | `run`, `identify`, `batch`, `watch` | 피팅 제외 2θ 구간 |
| `--two-theta-min` / `--two-theta-max` | `run`, `identify`, `batch`, `watch` | 분석 2θ 범위 제한 |
| `--external-id <ID>` | `run`, `identify`, `batch`, `watch`, `status` | 로봇/LIMS 연동 추적 ID |
| `--out summary.json` / `-q` | 전체 | JSON 파일 저장 / stdout 출력 숨김 |
| `--max-wait <초>` / `--no-wait` | `run`, `identify`, `batch`, `watch`, `status` | 폴링 최대 대기 / 제출 직후 즉시 반환 |

### 한 줄 용법

```powershell
xrd run sample.xrdml --mode elemental --elements "Bi,O,V" --target "VBiO4" --purity 85 --auto-adopt --out summary.json
xrd identify sample.xrdml --elements "Bi,O,V" --escalate --follow-escalation --out summary.json
xrd batch "data\*.xrdml" --recipe recipe.yaml --sequential --series-name "anneal" --export "out\summary.csv" --out-dir "out\tasks"
xrd watch "D:\XRD_Drop" --per-file-chemistry --out-dir "D:\XRD_Out" --export "D:\XRD_Out\log.csv" --archive-dir "D:\XRD_Done" --error-dir "D:\XRD_Failed"
xrd status --external-id "ROBOT-042" --wait --follow-escalation --out status.json
xrd cancel 15
```

> 고급/레거시 옵션(예: `--no-prefilter`, `--screening-timeout`, `--confirm-wavelength`)과 보조 명령(`library`, `inspect`)은 `--help` 목록에서만 숨겨져 있으며 기존 스크립트 호환을 위해 그대로 동작합니다.

---

## 03. 자율 실험 실전 워크플로우 3가지

### 패턴 A: 장비 드롭 폴더 무인 자동화 (`xrd watch`)

측정 장비 SW가 공유 폴더(`D:\XRD_Drop`)에 파일을 저장하면, 크기와 수정 시각이 `--settle 3`초 동안 변하지 않은 파일만 자동 제출합니다. 상태 파일로 재시작 후에도 중복 제출을 막습니다.

```powershell
xrd watch "D:\XRD_Drop" `
  --mode elemental --per-file-chemistry --settle 3 `
  --out-dir "D:\XRD_Out" --export "D:\XRD_Out\log.csv" `
  --archive-dir "D:\XRD_Done" --error-dir "D:\XRD_Failed"

# 기존 파일 포함 1회만 처리하고 종료할 때
xrd watch "D:\XRD_Drop" --once --include-existing --glob "*.xrdml" --mode identification --escalate --follow-escalation
```

### 패턴 B: 로봇/오케스트레이터 단일 시료 폐루프 (`xrd run` / `identify`)

단일 합성 시료의 목표상 생성 여부와 순도(`wt%`)를 판정하고 종료 코드(`$LASTEXITCODE`)로 다음 공정을 분기합니다.

```powershell
# 1) 정량 목표상 판정 (Rietveld 직접 실행)
xrd run "data\Bi2O3-V2O5_400C.xrdml" `
  --elements "Bi,O,V" --precursors "Bi2O3,V2O5" `
  --target "VBiO4" --purity 85 --auto-adopt `
  --external-id "RUN-042" -q --out summary.json

# 2) 또는 빠른 동정 후 애매하면 Rietveld로 자동 전환
# xrd identify "data\Bi2O3-V2O5_400C.xrdml" --elements "Bi,O,V" --escalate --follow-escalation --auto-adopt -q --out summary.json

switch ($LASTEXITCODE) {
  0 { Write-Host "PASS: 자동 판정 통과 (summary.json 확인)" -ForegroundColor Green }
  2 { Write-Host "REVIEW NEEDED: 웹 UI에서 검토 필요" -ForegroundColor Yellow }
  3 { Write-Host "RUNNING: 아직 진행 중 (xrd status로 재조회)" -ForegroundColor Cyan }
  default { Write-Host "ERROR: 분석 실패 또는 서버 오류 (exit=$LASTEXITCODE)" -ForegroundColor Red }
}
```

### 패턴 C: 다중 시료 트레이 및 열처리 시리즈 (`xrd batch`)

시료 트레이 전체나 온도/시간 시리즈(최대 50개)를 한 번에 제출합니다. `--sequential`을 켜면 이전 패턴의 정밀화 상을 다음 패턴의 시드로 이어서 속도와 일관성을 높입니다.

```powershell
# 이종 조성 트레이 (파일명 기반 원소 자동 추출)
xrd batch "data\tray\*.xrdml" --mode elemental --per-file-chemistry `
  --export "out\tray.csv" --out-dir "out\tasks"

# 열처리/반응 시리즈 (레시피 + 순차 정밀화)
xrd batch "data\series\*.xrdml" --recipe recipe.yaml `
  --sequential --series-name "anneal" `
  --export "out\series.csv" --out-dir "out\tasks"
```

---

## 04. 자동 판정 규약 (Exit Code, `summary.json`, `recipe.yaml`)

### 종료 코드(Exit Code)

| 코드 | 의미 | 자율 실험 처리 |
| --- | --- | --- |
| **`0`** | 모든 작업 `COMPLETED` 및 `needs_human_review == false` (또는 `--no-wait` 제출 성공) | 다음 합성/측정 단계 자동 진행 |
| **`1`** | 서버/입력/접속 오류 또는 `FIZZLED` / `CANCELLED` / `FAILED` / `ERROR` | 재시도 또는 알림 후 중단 |
| **`2`** | 분석 완료되었으나 `needs_human_review == true` (검토 필요) | 사람 검토 큐로 전달 (`verdict`, `reason_codes` 확인) |
| **`3`** | 작업이 `READY` / `QUEUED` / `RUNNING` / `CANCELLING` 진행 중 | 잠시 후 `xrd status` 재조회 |

### `summary.json` 핵심 필드

| 필드 | 설명 |
| --- | --- |
| `task_id` / `status` | 작업 번호 / 상태 (`COMPLETED`, `RUNNING`, `FIZZLED` 등) |
| `verdict` / `needs_human_review` | 최종 판정 (`high` / `check` / `expert` / `no_fit`) / 검토 필요 여부 (`bool`) |
| `rwp` / `gof` | Rietveld 적합도 지표 (`%`, 무차원) |
| `target_phase` | `query`, `found`, `wt_pct`, `esd`, `purity_target_pct`, `purity_met`, `matched_phases` |
| `phases` / `impurities` | 검출된 전체 상 목록 / 목표상 외 불순물 목록 |
| `unexplained_peaks` / `reason_codes` | 미설명 피크 목록 / 판정 사유 코드 목록 |

```json
{
  "task_id": 15,
  "status": "COMPLETED",
  "verdict": "high",
  "needs_human_review": false,
  "rwp": 5.08,
  "gof": 1.73,
  "target_phase": {
    "query": "VBiO4",
    "normalized_formula": "BiVO4",
    "found": true,
    "wt_pct": 91.2,
    "esd": 0.4,
    "purity_target_pct": 85.0,
    "purity_met": true,
    "matched_phases": ["VBiO4_15_(cod_9013437)"]
  },
  "phases": [ ... ],
  "impurities": [ ... ],
  "unexplained_peaks": [],
  "reason_codes": []
}
```

### `recipe.yaml` 최소 실전 템플릿

```yaml
user: "lab-auto"
mode: "elemental"                      # identification | elemental | reaction | known_mixture
elements: ["Bi", "O", "V"]
must_elements: ["O"]
precursors: ["Bi2O3", "V2O5"]
instrument_profile: "Aeris-fds-Pixcel1d-Medipix3"
wavelength: "Cu"                       # Cu | Co | Cr | Fe | Mo | nm 수치 (예: 0.15406)
two_theta_min: 10
two_theta_max: 90
excluded_ranges: []                    # 예: [[28.0, 29.5]]
use_cod: true
use_mp: false                          # 오프라인/MP 키 없을 때 false
target_phase: "VBiO4"
target_purity_pct: 85.0
auto_adopt_high: true
escalate_to_rietveld: true
```

---

## 05. Python 오케스트레이터(`DaraClient`) 및 LAN 분리 운영

### Python 폐루프 최소 예시

> `DaraClient()`는 하위 호환성 때문에 기본 URL이 `8000`입니다. `DARA.exe` 및 `xrd server` 연결 시 `"http://127.0.0.1:8898"`을 명시하세요.

```python
from dara.client import DaraClient

client = DaraClient("http://127.0.0.1:8898")
assert client.health()["status"] == "ok"

summary = client.submit(
    "sample.xrdml",
    mode="elemental",
    elements=["Bi", "O", "V"],
    precursors=["Bi2O3", "V2O5"],
    target_phase="VBiO4",
    target_purity_pct=85.0,
    use_mp=False,
    auto_adopt_high=True,
    external_id="EXP-001",
    wait=True,
)
passed = (not summary["needs_human_review"]) and bool((summary.get("target_phase") or {}).get("purity_met"))
print(summary["task_id"], summary["verdict"], summary["rwp"], passed)
```

### 장비 PC와 분석 서버 PC 분리 운영 (LAN 토큰 인증)

```powershell
# [분석 서버 PC] 토큰 지정 후 외부 접속 허용
$env:DARA_API_TOKEN = "your-secret-token"
xrd server --host 0.0.0.0 --port 8898

# [장비 PC] 동일 토큰과 서버 IP 지정
xrd watch "D:\XRD_Drop" --server "http://<서버IP>:8898" --token "your-secret-token" --per-file-chemistry --out-dir "D:\XRD_Out"
```

### 결과 Figure / CSV 빠른 추출 (선택)

```powershell
$id = 15
Invoke-WebRequest "http://127.0.0.1:8898/api/task/$id/figure.png?dpi=600&width_mm=170&hkl=true" -OutFile "task$id.png"
Invoke-WebRequest "http://127.0.0.1:8898/api/task/$id/table.csv" -OutFile "task$id.csv"
```

---

## 06. 문제 해결 (자주 겪는 5가지)

| 증상 | 해결 방법 |
| --- | --- |
| **`'xrd' 용어가 인식되지 않습니다`** | 설치 후 **새 터미널 창**을 여세요. 계속 안 되면 01절의 수동 `PATH` 등록 명령을 1회 실행하세요. |
| **`Cannot connect to DARA server at http://127.0.0.1:8898`** | `DARA.exe` 또는 `xrd server`가 켜져 있는지 확인하세요. 다른 포트라면 `--server` 또는 `$env:DARA_SERVER_URL`을 지정하세요. |
| **`400 MP_API_KEY is not set`** | 오프라인/장비 PC에서는 `--cod-only` 옵션을 붙이거나 `xrd config set --cod-only`로 기본 저장하세요. |
| **`401 Invalid or missing API token`** | 원격 서버의 `$env:DARA_API_TOKEN`과 동일한 값을 클라이언트 `--token`에 지정하세요. |
| **PowerShell `&&` 문법 오류 / Bruker RAW4 파일** | PowerShell 5.1은 `&&` 대신 `;`를 씁니다. 지원 확장자는 `.xrdml`, `.xy`, `.xye`, `.txt`, `.scn`, `.csv`, `.dat`, `.asc`, `.ras`, `.rasx`, `.brml`, `.raw`(RAW2)이며, RAW4/RAW1은 장비 SW에서 `.brml`이나 `.xy`로 내보내세요. |
