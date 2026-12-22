# DARA 터미널(CLI) 및 자동화 사용 매뉴얼

> 기준 버전: DARA Desktop **1.3.23** | 기본 단축어: **`xrd`** | 대상 환경: Windows PowerShell 5.1 / CMD / Linux, macOS bash  
> 웹 UI 조작 설명서는 [manual-ko.pdf](../manual-ko.pdf)를 참고하세요.

---

## 01. 초기 설치 및 `xrd` 단축어 설정

DARA CLI는 짧은 단축어 **`xrd`** 하나로 서버 실행, 상 동정, Rietveld 정밀화, 일괄 분석, 구조 라이브러리 관리를 모두 수행할 수 있습니다. (기존 `dara` 명령어도 동일한 별칭으로 계속 동작합니다.)

### 1.1 Windows 설치형 앱(`DARA-Setup-1.3.23.exe`) 초기 설치 시 자동 설정 (권장)

- **1) 설치 마법사 실행**: `DARA-Setup-1.3.23.exe`를 실행합니다. 관리자 권한 없이 사용자 폴더(`%LOCALAPPDATA%\Programs\DARA`)에 설치됩니다.
- **2) Structure library 단계**: **Starter structures: elements, oxides, hydroxides & carbonates** (`essentials`, 97개 원소 COD `1,310`개 구조, 약 `19.8 MB` / 디스크 `47 MB`, MP 키 불필요)가 기본 체크되어 있습니다. 전체 68원소 COD+MP 추천 라이브러리가 필요하면 **Full recommended library**를 추가로 체크하세요.
- **3) Select Additional Tasks 단계**: **Add the 'xrd' command-line shortcut to PATH** 항목이 **기본 체크**되어 있습니다. 설치가 끝나면 `%LOCALAPPDATA%\Programs\DARA\bin\xrd.cmd`가 생성되고 사용자 `PATH`에 자동 등록됩니다. (원하지 않을 때만 체크 해제하세요.)
- **4) Materials Project API key 단계**: 선택 사항입니다. 입력하면 사용자 환경변수 `MP_API_KEY`에 저장되며, 건너뛰어도 COD와 `essentials` 팩은 정상 동작합니다.
- **5) 설치 완료 확인**: **새 터미널 창(PowerShell 또는 CMD)** 을 열고 아래 명령으로 등록 여부를 확인합니다. (설치 전에 열려 있던 터미널은 새 `PATH`가 반영되지 않으므로 반드시 다시 열어야 합니다.)

```powershell
where.exe xrd      # 예상 출력: C:\Users\<사용자>\AppData\Local\Programs\DARA\bin\xrd.cmd
xrd --help         # 사용 가능한 명령: server, library, health, inspect, profiles, cancel, identify, run, batch, watch, status
```

> **참고**: `xrd.cmd`는 사내 프록시 및 HTTPS 재서명 환경에서 `tools\certs\dara-ca-bundle.pem`이 존재하면 `SSL_CERT_FILE` / `REQUESTS_CA_BUNDLE` / `CURL_CA_BUNDLE`을 자동으로 설정합니다. 또한 앱 제거(Uninstall) 시 사용자 `PATH`에서 `%LOCALAPPDATA%\Programs\DARA\bin` 항목도 자동 삭제됩니다.

### 1.2 이미 설치된 PC 수동 등록, PowerShell 프로필, 소스(`.venv`) / Linux, macOS

설치 시 체크를 해제했거나 구버전에서 업데이트해 `xrd`가 잡히지 않을 때, 또는 소스 체크아웃(`.venv`)을 직접 쓸 때 아래 중 한 가지를 선택하세요.

```powershell
# [방법 A] 설치형 앱 bin 폴더를 Windows 사용자 PATH에 영구 등록 (1회 실행 후 새 터미널 열기)
$bin = "$env:LOCALAPPDATA\Programs\DARA\bin"
$cur = [Environment]::GetEnvironmentVariable('Path', 'User')
if (($cur -split ';' | ForEach-Object { $_.TrimEnd('\') }) -notcontains $bin.TrimEnd('\')) {
  [Environment]::SetEnvironmentVariable('Path', ($cur.TrimEnd(';') + ';' + $bin), 'User')
}

# [방법 B] 현재 PowerShell 창에서만 임시 사용
$env:Path += ";$env:LOCALAPPDATA\Programs\DARA\bin"

# [방법 C] PowerShell 프로필($PROFILE) 함수로 등록 (설치형 앱 대신 저장소 .venv를 쓰고 싶을 때)
if (!(Test-Path $PROFILE)) { New-Item -Type File -Path $PROFILE -Force | Out-Null }
Add-Content $PROFILE "`nfunction xrd { & 'C:\경로\DARA-Desktop\.venv\Scripts\xrd.exe' @args }"
# 적용: . $PROFILE
```

**소스 체크아웃 / 개발 환경 / Linux, macOS**:

- 저장소 루트에서 `.\START.cmd -SetupOnly` 또는 `uv pip install -e .`를 실행하면 `pyproject.toml`의 `xrd = "dara.cli:main"` 설정에 따라 Windows는 `.venv\Scripts\xrd.exe`, Linux 및 macOS는 `.venv/bin/xrd`가 자동 생성됩니다.
- 가상환경을 활성화하면 바로 `xrd`를 쓸 수 있습니다. 활성화 없이 쓰려면 bash/zsh 프로필에 `alias`를 등록하세요.

```bash
# Linux / macOS — 가상환경 활성화 또는 ~/.bashrc / ~/.zshrc에 alias 등록
source /path/to/DARA-Desktop/.venv/bin/activate
# 또는: echo 'alias xrd="/path/to/DARA-Desktop/.venv/bin/xrd"' >> ~/.bashrc && source ~/.bashrc
xrd --help
```

### 1.3 기본 서버 주소(`8898`) 및 환경변수

`xrd`는 `DARA.exe`, `START.cmd`, `xrd server`와 동일하게 **`http://127.0.0.1:8898`** 에 기본 접속합니다. 별도로 `--server`를 매번 붙이지 않아도 됩니다.

| 항목 | 우선순위 / 기본값 | 설명 |
| --- | --- | --- |
| **서버 URL** | `--server` > 레시피 `server_url` > `$DARA_SERVER_URL` > `xrd config` > `http://127.0.0.1:8898` | 다른 PC나 포트의 DARA 서버에 붙을 때만 지정 (`localhost`/`127.0.0.1`은 프록시 자동 우회) |
| **MP API 키** | `MP_API_KEY` (사용자 환경변수 / 현재 셸) | Materials Project 구조 검색용 API 키 (생략 시 `--cod-only` 사용) |
| **LAN 인증** | `--token` > `$DARA_API_TOKEN` (서버/클라이언트 동일 설정) | `--host 0.0.0.0` 원격 운영 시 선택적 Bearer / `X-API-Key` 인증 (`/api/health` 제외) |
| **SDK 직접 호출** | `DaraClient()` 기본값 `http://127.0.0.1:8000` | Python 코드 하위 호환용; 웹 서버(`8898`) 연결 시 URL 명시 권장 |

```powershell
# 다른 호스트/포트 서버에 연결하거나 MP 키를 현재 세션에만 지정할 때
$env:DARA_SERVER_URL = "http://192.168.0.10:8898"
$env:MP_API_KEY = "여기에_MP_API_키"
```

```bash
# bash / Linux / macOS
export DARA_SERVER_URL="http://192.168.0.10:8898"
```

---

## 02. CLI 실행 파이프라인 및 실전 워크플로우

`xrd` CLI는 클라이언트 명령어이며, 실제 XRD 피팅, 데이터베이스 조회, 워커 처리는 로컬 또는 원격 DARA 서버(`http://127.0.0.1:8898`)가 수행합니다. 따라서 분석 명령을 실행하기 전에 `DARA.exe`를 켜 두거나 별도 터미널에서 `xrd server`를 실행해야 합니다.

### 2.1 실행 구조: 오프라인 명령 vs 서버 필수 명령

```text
[1회 준비] xrd library download / xrd profiles / xrd config set (서버 없이 가능)
      |
      v
[서버 상주] DARA.exe 실행 또는 터미널 A에서 `xrd server` 실행 (127.0.0.1:8898)
      |
      v
[터미널 B / 자동화 스크립트]
  xrd health -> xrd inspect -> xrd identify / run / batch / watch
      |
      v
[결과 활용] summary.json / CSV / 종료 코드(0,1,2,3) 분기 -> Figure PNG/PDF, 보고서 ZIP 추출
```

| 구분 | 해당 명령 | 동작 방식 |
| --- | --- | --- |
| **서버 없이 동작 (오프라인)** | `xrd --help`, `xrd <명령> --help`, `xrd library ...`, `xrd config show\|set\|unset\|reset`, `xrd profiles` (로컬 기본 URL) | 서버 미기동 상태에서도 즉시 실행됩니다. `xrd profiles`는 로컬 서버 미응답 시 설치된 프로파일을 디스크에서 자동 조회(`"source": "local"`)합니다. |
| **서버 기동 명령** | `xrd server`, `DARA.exe`, `START.cmd` | `http://127.0.0.1:8898`에서 백엔드 API와 워커 프로세스를 상주 실행합니다. |
| **서버 실행 필수** | `xrd health`, `xrd inspect`, `xrd identify`, `xrd run`, `xrd batch`, `xrd watch`, `xrd status`, `xrd cancel`, REST API, Python SDK | 실행 중인 DARA 서버에 HTTP 요청을 전송합니다. 서버가 꺼져 있으면 즉시 안내 메시지 출력 후 종료 코드 `1`을 반환합니다. |

### 2.2 표준 실행 파이프라인 (5단계)

- **1단계 (1회 준비, 오프라인 가능)**: `xrd library status --packs essentials`로 오프라인 구조 라이브러리를 확인하고(없으면 `xrd library download --packs essentials --sources cod --workers 4`), `xrd profiles`로 장비 프로파일 이름을 확인한 뒤 자주 쓰는 장비명과 기본 옵션을 `xrd config set --profile ... --wavelength Cu --cod-only --user krict`로 저장해 둡니다(4.8절 참고).
- **2단계 (서버 상주)**: `DARA.exe`를 실행하거나 **터미널 A**에서 `xrd server`를 실행해 둡니다. (`Ctrl+C`로 종료할 때까지 유지)
- **3단계 (연결 및 파일 점검)**: **터미널 B**에서 `xrd health`로 서버 상태를 확인하고, `xrd inspect <패턴파일>`로 파장과 프로파일을 점검합니다.
- **4단계 (분석 실행 및 분기)**: `xrd identify` 또는 `xrd run`을 `--out summary.json`과 함께 실행하고 `$LASTEXITCODE`(`0`/`1`/`2`/`3`)로 통과, 검토 필요, 실패 여부를 분기합니다.
- **5단계 (산출물 추출)**: `summary.json`에서 `task_id`를 읽어 고해상도 Figure, CSV 테이블, 보고서 ZIP을 저장합니다.

```powershell
# [터미널 A] DARA 서버 실행 (또는 DARA.exe가 이미 실행 중이면 생략)
xrd server

# [터미널 B] 3단계 ~ 5단계 연속 실행 (PowerShell 5.1)
xrd health
if ($LASTEXITCODE -ne 0) { throw "DARA 서버에 연결할 수 없습니다. 터미널 A에서 xrd server 또는 DARA.exe를 먼저 실행하세요." }

$pat = "data\sample.xrdml"
xrd inspect $pat
xrd run $pat --mode elemental --elements "Bi,O,V" --cod-only --out summary.json
$rc = $LASTEXITCODE
if ($rc -notin 0, 2) { throw "분석 실패 (종료 코드: $rc)" }

$taskId = (Get-Content summary.json -Raw | ConvertFrom-Json).task_id
Invoke-WebRequest "http://127.0.0.1:8898/api/task/$taskId/figure.png?dpi=600&width_mm=170&hkl=true" -OutFile "task$taskId.png"
Invoke-WebRequest "http://127.0.0.1:8898/api/task/$taskId/table.csv" -OutFile "task$taskId.csv"
Invoke-WebRequest "http://127.0.0.1:8898/api/task/$taskId/report.zip?hkl=true" -OutFile "task$taskId-report.zip"
```

### 2.3 실전 워크플로우 3가지

#### 워크플로우 A: 단일 시료 빠른 동정 -> 필요 시 Rietveld 자동 전환 -> Figure 및 보고서 저장

`xrd identify`로 빠르게 상 동정을 수행하고, 애매하면 `--escalate --follow-escalation`으로 Rietveld 정밀화까지 자동 이어서 완료한 뒤 산출물을 저장합니다.

```powershell
xrd identify "data\Bi2O3-V2O5_400C.xrdml" `
  --elements "Bi,O,V" --precursors "Bi2O3,V2O5" `
  --escalate --follow-escalation --auto-adopt --cod-only `
  --out summary.json

$rc = $LASTEXITCODE
if ($rc -in 0, 2) {
  $taskId = (Get-Content summary.json -Raw | ConvertFrom-Json).task_id
  Invoke-WebRequest "http://127.0.0.1:8898/api/task/$taskId/figure.png?dpi=600&width_mm=170&hkl=true" -OutFile "sample_figure.png"
  Invoke-WebRequest "http://127.0.0.1:8898/api/task/$taskId/report.zip?hkl=true" -OutFile "sample_report.zip"
  if ($rc -eq 2) { Write-Host "REVIEW NEEDED: 웹 UI에서 Task $taskId 결과를 확인하세요." -ForegroundColor Yellow }
} else {
  Write-Host "ERROR: 분석 실패 (exit=$rc)" -ForegroundColor Red
}
```

#### 워크플로우 B: 열처리/조성 시리즈 일괄 분석 (레시피 + 순차 피팅 + CSV 집계)

공통 조건은 `recipe.yaml`(5절 참고)에 저장하고, `--sequential`로 이전 패턴의 정밀화 상을 다음 패턴의 시드(Seed)로 이어서 일괄 분석합니다.

```powershell
xrd batch "data\series\*.xrdml" `
  --recipe recipe.yaml --sequential --series-name "anneal" `
  --export "out\summary.csv" --out-dir "out\tasks"

switch ($LASTEXITCODE) {
  0 { Write-Host "PASS: 모든 시료 자동 판정 통과 (out\summary.csv 확인)" -ForegroundColor Green }
  2 { Write-Host "REVIEW NEEDED: 일부 시료에 사람 검토 필요 (out\summary.csv의 needs_human_review 확인)" -ForegroundColor Yellow }
  default { Write-Host "ERROR: 실패 또는 서버 오류 (exit=$LASTEXITCODE)" -ForegroundColor Red }
}
```

#### 워크플로우 C: XRD 장비 PC 무인 자동 분석 파이프라인 (드롭 폴더 감시 + LAN 분리 운영)

장비 PC가 측정 완료 파일을 공유 폴더(`D:\XRD_Drop`)에 저장하면 자동으로 안정화를 대기하고, 파일명 기반 원소 추출로 분석한 뒤 결과 JSON/CSV 저장 및 완료/오류 폴더 분리를 수행합니다.

```powershell
# [터미널 A - 분석 서버 PC] 로컬 전용 실행 또는 LAN 분리 운영 시 --host 0.0.0.0 + 토큰 설정
# LAN 운영 예: $env:DARA_API_TOKEN = "your-secret-token"; xrd server --host 0.0.0.0 --port 8898
xrd server

# [터미널 B - 장비 PC 또는 동일 PC] 드롭 폴더 자동 감시
# LAN 서버에 접속할 때는 --server "http://<서버IP>:8898" --token "your-secret-token" 추가
xrd watch "D:\XRD_Drop" `
  --mode elemental --cod-only --per-file-chemistry `
  --settle 3 --scan-interval 2 `
  --out-dir "D:\XRD_Out" --export "D:\XRD_Out\log.csv" `
  --archive-dir "D:\XRD_Done" --error-dir "D:\XRD_Failed"
```

---

## 03. 런처, 서버, 업데이터 명령어

### 3.1 `xrd server` (웹 서버 직접 실행)

헤드리스 CLI 작업이나 별도 백그라운드 서버가 필요할 때 `xrd server`를 실행합니다. (`DARA.exe`나 `START.cmd`가 이미 켜져 있으면 중복 실행하지 마세요.)

```powershell
xrd server
xrd server --host 127.0.0.1 --port 8898
```

| 옵션 (`xrd server --help`) | 환경변수 | 기본값 | 설명 |
| --- | --- | --- | --- |
| `--host <주소>` | `DARA_SERVER_HOST` | `127.0.0.1` | 바인딩 호스트 (`0.0.0.0` 지정 시 외부 접속 허용) |
| `--port <포트>` | `DARA_SERVER_PORT` | `8898` | HTTP 서버 포트 |
| `--database_backend` | `DARA_SERVER_DATABASE_BACKEND` | `monty` | `monty` 또는 `mongodb` |
| `--montydb_path <경로>` | `DARA_SERVER_MONTYDB_PATH` | `~/.dara-server/montydb` | MontyDB 저장 폴더 경로 |
| `--mongodb_host` / `--mongodb_port` | `DARA_SERVER_MONGODB_HOST` / `_PORT` | `localhost` / `27017` | MongoDB 접속 정보 |
| `--mongodb_database` | `DARA_SERVER_MONGODB_DATABASE` | `dara_server` | MongoDB 데이터베이스 이름 |
| `--mongodb_username` / `--mongodb_password` | `DARA_SERVER_MONGODB_USERNAME` / `_PASSWORD` | `null` | MongoDB 인증 정보 |

> **참고**: `START.cmd`는 유휴 자동 종료(`DARA_IDLE_SHUTDOWN=1`)를 켜고 실행하지만, `xrd server` 직접 실행 시에는 꺼져 있어 터미널에서 `Ctrl+C`로 끌 때까지 상주합니다. (자동화 및 CLI 작업에 적합)

### 3.2 `START.cmd` / `start_dara_web.ps1` 스위치 (소스 체크아웃 전용)

```powershell
.\START.cmd -NoBrowser -NoUpdateCheck
.\START.cmd -SetApiKey
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\start_dara_web.ps1 -SetupOnly
```

| 스위치 | 동작 |
| --- | --- |
| `-NoBrowser` | 서버만 기동하고 브라우저 창을 자동으로 열지 않음 (헤드리스 서버용) |
| `-SetApiKey` | Materials Project(`MP_API_KEY`) 입력 창을 다시 열어 키 저장/교체 |
| `-SkipApiKeySetup` | 첫 실행 시 MP 키 입력 창을 건너뜀 (`COD`만 사용 가능) |
| `-NoUpdateCheck` | 시작 전 GitHub 최신 커밋 확인 생략 |
| `-SetupOnly` | `.venv`, 의존성, BGMN 점검만 수행하고 서버를 켜지 않고 종료 |
| `-Offline` | 네트워크 접속 없이 실행 (`UV_OFFLINE=1` 적용, BGMN 다운로드 불가) |
| `-Reinstall` | `.venv`를 초기화(`uv venv --clear`)하고 패키지 재설치 |
| `-StartupTimeoutSeconds <초>` | 서버 기동 대기 제한시간 (기본값 `180`) |
| `-PythonExe "<경로>"` | 자동 설치 대신 지정한 Python 인터프리터 직접 사용 (`DARA_PYTHON` 환경변수와 동일) |

### 3.3 `UPDATE.cmd` / `scripts\update_dara.ps1`

Git 없이 GitHub 저장소에서 변경된 파일만 해시 검증 후 교체합니다. (설치형 `DARA.exe`의 **Settings → Update app**과는 별도로 소스 체크아웃 폴더를 갱신할 때 사용합니다.)

```powershell
.\UPDATE.cmd
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\update_dara.ps1 -CheckOnly
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\update_dara.ps1 -Yes
```

| 스위치 | 동작 |
| --- | --- |
| `-CheckOnly` | 업데이트 유무만 확인 (새 버전이 있으면 종료 코드 `10` 반환, 파일 변경 없음) |
| `-Yes` | 확인 질문 없이 즉시 업데이트 적용 |
| `-Force` | 로컬 수정사항이 있는 Git 체크아웃도 강제로 덮어씀 |

---

## 04. 헤드리스 분석 CLI (`xrd identify`, `run`, `batch`, `watch`, `status`)

모든 분석 및 운영 서브커맨드는 결과를 **JSON**으로 표준 출력(stdout)하며, `--out <파일>`로 저장하거나 `-q`(`--quiet`)로 화면 출력을 끌 수 있습니다.

### 4.0 서버 점검, 파일 검사, 작업 제어 명령

```powershell
xrd health                                # 서버/워커 생존 및 인증 활성화 여부 확인
xrd profiles                              # 사용 가능한 장비 프로파일 목록 조회 (로컬 서버 꺼짐 시 디스크에서 자동 조회)
xrd inspect sample.xrdml                  # 파일 유효성, 파장, 프로파일 추천, 품질 진단
xrd cancel 6                              # 대기/실행 중인 작업 취소
```

### 4.1 공통 옵션 및 분석 옵션

| 옵션 | 대상 명령 | 설명 |
| --- | --- | --- |
| `--server <URL>` | 전체 | DARA 서버 주소 (기본값: `$DARA_SERVER_URL` 또는 `http://127.0.0.1:8898`) |
| `--token <토큰>` | 전체 | LAN 서버 인증 토큰 (기본값: `$DARA_API_TOKEN`) |
| `--timeout <초>` | 전체 | HTTP 요청 타임아웃 (기본값: `60`) |
| `--out <파일>` | 전체 | JSON 결과를 지정 경로에 저장 |
| `-q`, `--quiet` | 전체 | stdout JSON 출력 숨김 (스크립트 종료 코드 확인용) |
| `--elements <CSV>` | `identify`, `run`, `batch`, `watch` | 원소 목록 (예: `"Bi,O,V"`) |
| `--must <CSV>` | `identify`, `run`, `batch`, `watch` | 반드시 포함할 필수 원소 (예: `"O"`) |
| `--precursors <CSV>` | `identify`, `run`, `batch`, `watch` | 전구체/예상 화학식 목록 (예: `"Bi2O3,V2O5"`) |
| `--recipe <파일>` | `identify`, `run`, `batch`, `watch` | YAML(`.yaml`/`.yml`) 또는 JSON 레시피 파일 경로 |
| `--target <화학식>` | `identify`, `run`, `batch`, `watch` | 목표 생성상 화학식 (순도 판정 기준) |
| `--purity <wt%>` | `identify`, `run`, `batch`, `watch` | 목표 상 최소 순도 기준 (`wt%`) |
| `--auto-adopt` | `identify`, `run`, `batch`, `watch` | High confidence 결과를 자동 채택(`Adopted`) |
| `--user <이름>` | `identify`, `run`, `batch`, `watch` | 제출자 이름 (기본: 레시피 값 또는 `'cli'`) |
| `--profile <프로파일명>` | `identify`, `run`, `batch`, `watch` | 장비 프로파일 이름 (예: `Aeris-fds-Pixcel1d-Medipix3`) |
| `--wavelength <값>` | `identify`, `run`, `batch`, `watch` | X선 선원(`Cu`, `Co`, `Cr`, `Fe`, `Mo`) 또는 **nm** 수치 (예: Cu = `0.15406`) |
| `--confirm-wavelength` | `identify`, `run`, `batch`, `watch` | 파일 내 기록 파장과 다를 때도 확인 없이 진행 |
| `--no-mp`, `--cod-only` | `identify`, `run`, `batch`, `watch` | Materials Project 미사용 (오프라인 및 `MP_API_KEY` 없는 장비 PC 필수) |
| `--no-cod` | `identify`, `run`, `batch`, `watch` | COD 미사용 |
| `--excluded <구간>` | `identify`, `run`, `batch`, `watch` | 피팅 제외 2θ 구간 (예: `"28-29.5,43-45"`) |
| `--max-wait <초>` | `identify`, `run`, `batch`, `watch`, `status` | 완료 폴링 최대 대기 시간 |
| `--poll-interval <초>` | `identify`, `run`, `batch`, `watch`, `status` | 완료 폴링 간격 (일시적 통신 오류 5회 자동 재시도) |
| `--no-wait` | `identify`, `run`, `batch`, `watch` | 작업 완료를 기다리지 않고 제출 직후 ID만 반환 |

### 4.2 `xrd identify` — 자동 상 동정 (Search-match 기반)

```powershell
# 1) 기본 동정 후 결과 대기 + JSON 저장
xrd identify dataset\binary_reactions\Bi2O3-V2O5_400C_60min.xrdml `
  --elements "Bi,O,V" --precursors "Bi2O3,V2O5" --out result.json

# 2) 필요 시 Rietveld 정밀화까지 자동 에스컬레이션(--escalate)하고 완료 대기(--follow-escalation)
xrd identify sample.xrdml --elements "Li,Co,O" --escalate --follow-escalation --auto-adopt
```

추가 전용 옵션: `--escalate`, `--follow-escalation`, `--external-id <ID>`, `--idempotency-key <키>`, `--sample <라벨>`, `--two-theta-min <각도>`, `--two-theta-max <각도>`.

### 4.3 `xrd run` — Rietveld 정밀화 제출

```powershell
# Elemental(Rietveld phase search) / Reaction / Known-phase refinement 실행
xrd run sample.xrdml --mode elemental --elements "Bi,O,V" --precursors "Bi2O3,V2O5" `
  --sample "BV_400C" --two-theta-min 10 --two-theta-max 90 --target "VBiO4" --purity 85 --auto-adopt
```

전용 옵션: `--mode {elemental,reaction,known_mixture}`, `--cif <파일>` (반복 지정 가능), `--internal-standard "Al2O3:10"`, `--temperature <°C>`, `--atmosphere <분위기>`, `--external-id`, `--idempotency-key`, `--sample`, `--two-theta-min`, `--two-theta-max`.

> **오프라인 / MP 키 없는 장비 PC**: `xrd run`은 기본적으로 `use_mp=true`이므로 `MP_API_KEY`가 없으면 HTTP `400`이 발생합니다. 이때 `--cod-only`(또는 `--no-mp`) 옵션을 붙이세요.

### 4.4 `xrd batch` — 일괄 분석 및 순차(Sequential) 시리즈

패턴 파일 경로, 폴더, 와일드카드(`*.xrdml`)를 여러 개 넘겨 일괄 실행하고 요약 CSV 및 패턴별 JSON을 생성합니다.

```powershell
# 폴더 내 모든 패턴을 순차(Sequential) 시리즈로 분석 후 CSV + 개별 요약 JSON 저장
xrd batch "data\anneal_series\*.xrdml" `
  --mode elemental --elements "Zn,O" --sequential --series-name "ZnO_anneal" `
  --export "out\series_summary.csv" --out-dir "out\tasks"
```

전용 옵션:
- `--mode {identification,elemental,reaction,known_mixture}`
- `--per-file-chemistry`: 파일명에서 원소 및 화학식을 자동 추출(이종 시료 트레이용)
- `--external-id <ID>` / `--idempotency-key <키>`: 다중 파일 비순차 배치 시 파일별 멱등성 키 접미사 자동 부여
- `--escalate`, `--follow-escalation` (`identification` 모드에서 사용)
- `--sequential`: 온도/시간 시리즈를 이전 패턴의 정밀화 상으로 시드(Seed) 연동 (**최대 50개 파일**)
- `--no-sequential-fallback`: 시드 피팅 실패 시 전체 탐색 재시도 끄기
- `--series-name <이름>`: 시리즈 이름 지정
- `--two-theta-min` / `--two-theta-max` / `--temperature` / `--atmosphere`
- `--export <CSV경로>`: 20개 컬럼 요약 CSV 저장 (`task_id`, `verdict`, `needs_human_review`, `rwp`, `gof`, `phases` 등)
- `--out-dir <폴더>`: 패턴별 `<파일명>.summary.json` 저장

> **참고**: `.xrdml`, `.xy`, `.xye`, `.txt`, `.scn`, `.csv`, `.dat`, `.asc`, `.ras`, `.rasx`, `.brml`, `.raw`(RAW2)를 자동 인식합니다. (최신 Bruker `RAW4`/`RAW1`은 장비 SW에서 `.brml`/`.xy`로 내보내기 필요; Rigaku `.rasx` 감쇠기(attenuator) 계수 및 `.xrdml` `Mo` 아노드 자동 인식 지원; 다중 스캔 파일은 첫 스캔만 로드.)

### 4.5 `xrd status` — 진행 중/완료 작업 조회

```powershell
xrd status 6 --wait --follow-escalation
xrd status --external-id "ROBOT-RUN-042" --wait --out status.json
```

전용 옵션: `task_id` (위치 인자), `--external-id <ID>`, `--wait`, `--follow-escalation`.

### 4.6 CLI 종료 코드(Exit Code) 규약 (자동화 분기용)

| 종료 코드 | 의미 | 자동화 파이프라인 처리 |
| --- | --- | --- |
| **`0`** | 모든 작업이 `COMPLETED`이며 `needs_human_review == false` (또는 `--no-wait` 제출 성공) | 다음 공정으로 자동 진행 |
| **`1`** | 서버 오류, `FIZZLED` / `CANCELLED` / `FAILED` / `ERROR`, 또는 입력/접속 오류 | 재시도 또는 알림 후 중단 |
| **`2`** | 분석은 완료되었으나 하나 이상의 작업이 `needs_human_review == true` | 사람이 웹 UI에서 검토 및 채택 필요 |
| **`3`** | `--wait` 없이 조회한 작업이 아직 `READY` / `QUEUED` / `RUNNING` / `CANCELLING` 진행 중 | 잠시 후 다시 `xrd status` 폴링 |

```powershell
xrd run sample.xrdml --mode elemental --elements "Bi,O,V" --cod-only -q --out summary.json
switch ($LASTEXITCODE) {
  0 { "PASS: 자동 판정 통과" }
  2 { "REVIEW NEEDED: 사람이 웹 UI에서 확인 필요" }
  3 { "RUNNING: 아직 진행 중 (잠시 후 재조회)" }
  default { "ERROR: 실패 또는 서버 오류" }
}
```

### 4.7 `xrd watch` — 장비 드롭 폴더 자동 감시

XRD 장비 SW가 저장하는 폴더를 감시하며, 파일 크기와 수정시각이 `--settle` 초 이상 변하지 않고 잠금이 해제된 파일만 자동으로 제출합니다. 상태 파일(`.xrd-watch-state.json`)을 기록하므로 재시작해도 중복 제출되지 않습니다.

```powershell
# 장비 공유 폴더를 2초 주기로 감시(신규 파일만, 파일 안정화 3초 대기, 파일명 기반 원소 추출)
xrd watch "D:\XRD_Drop" --mode elemental --cod-only --per-file-chemistry `
  --settle 3 --scan-interval 2 --out-dir "D:\XRD_Out" --export "D:\XRD_Out\log.csv" `
  --archive-dir "D:\XRD_Done" --error-dir "D:\XRD_Failed"

# 기존 파일 포함 1회 실행 후 종료(--once --include-existing)
xrd watch "D:\XRD_Drop" --once --include-existing --glob "*.xrdml" --mode identification --escalate --follow-escalation
```

주요 옵션: `--mode`, `--glob`, `--recursive`, `--settle <초>`(기본 `3.0`), `--scan-interval <초>`(기본 `1.0`), `--include-existing`, `--state-file`, `--out-dir`, `--export`, `--archive-dir`, `--error-dir`, `--once`, `--per-file-chemistry`, `--external-id <접두어>`, `--cif`, `--internal-standard`. (각 이벤트는 stdout에 NDJSON으로 출력되며 `Ctrl+C`로 안전 종료됩니다.)

### 4.8 `xrd config` — 장비명 및 기본 옵션 영구 저장

긴 장비 프로파일 이름, 파장, `COD` 전용 모드, 제외 구간, 사용자 이름 등을 한 번만 저장해 두면 이후 `xrd identify`, `run`, `batch`, `watch`, `health` 명령마다 반복 입력하지 않아도 됩니다. 설정 파일은 `%USERPROFILE%\.dara\cli-defaults.json` (`$DARA_CLI_CONFIG`로 경로 변경 가능)에 저장되며 서버가 꺼져 있어도 오프라인으로 동작합니다.

```powershell
# 1) 장비 프로파일 및 자주 쓰는 기본값 저장 (로컬 서버 기준 오타 자동 검증, 강제 저장은 --force)
xrd config set --profile Aeris-fds-Pixcel1d-Medipix3 --wavelength Cu `
  --cod-only --user krict --two-theta-min 10 --two-theta-max 90 --excluded "28-29.5"

# 2) 기존 레시피 YAML/JSON에서 기본값 일괄 가져오기
xrd config set --from-recipe recipe.yaml

# 3) 현재 저장된 기본값 확인 / 일부 키 해제(별칭 지원) / 전체 초기화
xrd config show
xrd config unset profile cod-only
xrd config reset
```

우선순위(높음 -> 낮음): **명시 CLI 플래그** > **`--recipe <파일>`** > **`xrd config` 저장값** > 내장 기본값. 저장된 `server_url`은 `--server`, 레시피, `$DARA_SERVER_URL`이 모두 없을 때만 적용되며, `xrd run`에서는 저장된 `mode: "identification"`을 자동으로 제외합니다.

```powershell
# 저장된 기본값을 1회만 덮어쓰거나 완전히 무시하는 방법
xrd run sample.xrdml --elements "Bi,O,V" --mp --no-auto-adopt   # MP 켜기, 자동 채택 끄기
xrd identify sample.xrdml --elements "Bi,O,V" --no-escalate     # 자동 Rietveld 전환 끄기
xrd run sample.xrdml --elements "Bi,O,V" --no-defaults          # 저장된 기본값 전체 무시
```

---

## 05. 레시피(Recipe) YAML / JSON 파일 규격

`xrd ... --recipe recipe.yaml`로 공통 분석 조건을 파일화하고, CLI 인자로 필요한 항목만 덮어쓸 수 있습니다. 허용되지 않은 키가 있으면 오류로 즉시 중단됩니다(`RECIPE_ALLOWED_KEYS`).

| 키 | 타입 / 예시 | 설명 |
| --- | --- | --- |
| `server_url` | `"http://127.0.0.1:8898"` | 기본 서버 URL (`--server` 미지정 시 사용) |
| `user` | `"krict"` | 제출자 이름 |
| `mode` | `identification` \| `elemental` \| `reaction` \| `known_mixture` | 분석 모드 |
| `elements` | `["Bi", "O", "V"]` | 탐색 원소 목록 |
| `must_elements` | `["O"]` | 필수 원소 목록 |
| `precursors` | `["Bi2O3", "V2O5"]` | 전구체 / 예상 화학식 |
| `instrument_profile` | `"Aeris-fds-Pixcel1d-Medipix3"` | 장비 프로파일 ID |
| `wavelength` | `"Cu"` 또는 `0.15406` | X선 선원 또는 **nm** 단위 파장 (Cu = `0.15406` nm, Å 아님) |
| `two_theta_min` / `two_theta_max` | `10.0` / `90.0` | 분석 2θ 구간 제한 |
| `excluded_ranges` | `[[28.0, 29.5]]` | 피팅에서 제외할 2θ 구간 |
| `target_phase` / `target_purity_pct` | `"VBiO4"` / `85.0` | 목표 상 및 순도 판정 기준 |
| `auto_adopt_high` | `true` / `false` | High confidence 자동 채택 |
| `escalate_to_rietveld` | `true` / `false` | `identify` 후 필요 시 Rietveld 자동 전환 |
| `sequential` / `sequential_fallback` | `true` / `true` | `batch` 시리즈 순차 정밀화 및 폴백 여부 |
| `use_cod` / `use_mp` | `true` / `true` | COD / Materials Project 사용 여부 |
| `mp_e_hull_cutoff` / `max_mp_structures` | `0.05` / `100` | MP 에너지 컷오프(eV/atom) 및 상한 개수 |
| `temperature` / `atmosphere` | `800` / `"air"` | Reaction check 반응 온도(°C) 및 분위기 |

```yaml
# recipe.yaml 예시
server_url: "http://127.0.0.1:8898"
user: "lab-auto"
mode: "elemental"
elements: ["Bi", "O", "V"]
must_elements: ["O"]
precursors: ["Bi2O3", "V2O5"]
instrument_profile: "Aeris-fds-Pixcel1d-Medipix3"
wavelength: "Cu"
two_theta_min: 10
two_theta_max: 100
use_cod: true
use_mp: true
mp_e_hull_cutoff: 0.05
max_mp_structures: 100
target_phase: "VBiO4"
target_purity_pct: 80.0
auto_adopt_high: true
```

---

## 06. 오프라인 구조 라이브러리 관리 (`xrd library`)

`xrd library`는 `python -m dara.structure_library`와 완전히 동일하게 동작하며, 서버가 꺼져 있어도 로컬 캐시 조회, 다운로드, Bragg stick 사전 계산이 가능합니다.

```powershell
# 1) 제공 팩 목록 및 설명 확인
xrd library packs

# 2) 현재 로컬 캐시 상태 및 커버율 확인 (JSON 가능)
xrd library status --packs essentials --json
xrd library status --packs recommended --json

# 3) 다운로드 용량 및 시간 예상치 계산
xrd library estimate --packs recommended --elements Li Co O

# 4) 초기 스타터 팩(전 원소, 이원 산화물, 수산화물, 탄산염, COD 전용) 또는 추천 팩 다운로드
xrd library download --packs essentials --sources cod --workers 4
xrd library download --packs recommended --elements Bi V --sources cod,mp --workers 4
```

주요 옵션: `--json`, `--packs [ID...]`, `--elements [원소...]`, `--sources cod,mp`, `--no-sticks` (stick 사전계산 생략), `--workers <N>`, `--cancel-file <경로>`, `--progress-json`.

---

## 07. REST API 터미널 직접 호출 (PowerShell / curl)

서버가 `http://127.0.0.1:8898`에서 동작 중일 때 브라우저 없이 모든 분석, Figure, 보고서, 내보내기 엔드포인트를 직접 호출할 수 있습니다. (대화형 API 문서: `http://127.0.0.1:8898/docs`)

### 7.1 상태 확인, 작업 조회, CSV 다운로드

```powershell
# 서버 상태 및 작업 목록 확인
Invoke-RestMethod http://127.0.0.1:8898/api/health
Invoke-RestMethod "http://127.0.0.1:8898/api/tasks?page=1&limit=10"

# 특정 작업(예: Task 6)의 기계판독 요약 JSON 및 CSV 테이블 저장
Invoke-RestMethod http://127.0.0.1:8898/api/task/6/summary.json | ConvertTo-Json -Depth 6 | Out-File task6_summary.json -Encoding utf8
Invoke-WebRequest http://127.0.0.1:8898/api/task/6/table.csv -OutFile task6_phases.csv
Invoke-WebRequest http://127.0.0.1:8898/api/task/6/observed-peaks.csv -OutFile task6_obs_peaks.csv
Invoke-WebRequest http://127.0.0.1:8898/api/task/6/cell-refinement.csv -OutFile task6_cell.csv
```

### 7.2 고해상도 Figure, 편집 반영 Figure, 보고서, 외부 포맷 내보내기

```powershell
# 1) 기본 Publication Figure 다운로드 (png | svg | pdf)
Invoke-WebRequest "http://127.0.0.1:8898/api/task/6/figure.png?dpi=600&width_mm=170&hkl=true" -OutFile task6_figure.png
Invoke-WebRequest "http://127.0.0.1:8898/api/task/6/figure.pdf?width_mm=85&hkl=false" -OutFile task6_figure_85mm.pdf

# 2) Interactive Figure 커스텀 편집 반영 PNG/SVG/PDF 생성 (POST /api/task/{id}/figure-interactive)
$body = @{
  format = "png"
  width_mm = 170
  dpi = 300
  hkl = $true
  custom = @{
    xlabel = "2\theta (deg)"
    text_boxes = @(@{ id = "t1"; text = "Sample A (400 C)"; ax_x = 0.55; ax_y = 0.72; color = "#000000"; fontsize = 9; boxed = $true })
  }
} | ConvertTo-Json -Depth 5
Invoke-WebRequest -Method Post -Uri "http://127.0.0.1:8898/api/task/6/figure-interactive" `
  -ContentType "application/json" -Body $body -OutFile task6_edited.png

# 3) 보고서(HTML 또는 PDF+DOCX ZIP) 및 외부 Rietveld 프로그램 번들 ZIP 다운로드
Invoke-WebRequest "http://127.0.0.1:8898/api/task/6/report?hkl=true" -OutFile task6_report.html
Invoke-WebRequest "http://127.0.0.1:8898/api/task/6/report.zip?hkl=true" -OutFile task6_report_bundle.zip
Invoke-WebRequest "http://127.0.0.1:8898/api/task/6/export/profex" -OutFile task6_profex.zip
# 지원 export 형식: profex | topas | gsas2 | highscore

# 4) 시리즈 Stacked Figure (GET)
Invoke-WebRequest "http://127.0.0.1:8898/api/series/my_series/figure.png?dpi=600&width_mm=170&peaks=hkl" -OutFile series.png
```

```bash
# curl로 패턴 제출(POST /api/submit)
curl -X POST http://127.0.0.1:8898/api/submit \
  -F "pattern_file=@Bi2O3-V2O5_400C_60min.xrdml" \
  -F "user=cli" \
  -F "analysis_mode=elemental" \
  -F 'elements=["Bi","O","V"]' \
  -F 'precursor_formulas=["Bi2O3","V2O5"]'
```

---

## 08. Python SDK (`DaraClient`) 빠른 레퍼런스

> `DaraClient()`는 하위 호환성 때문에 기본 URL이 `http://127.0.0.1:8000`입니다. `DARA.exe`, `START.cmd`, `xrd server`에 연결할 때는 `"http://127.0.0.1:8898"` 또는 `DARA_SERVER_URL` 환경변수를 지정하세요.

```python
from pathlib import Path
from dara.client import DaraClient, load_recipe, summaries_to_csv

client = DaraClient("http://127.0.0.1:8898")
print(client.health())

# 1) 단일 패턴 동정 -> 필요 시 Rietveld 자동 에스컬레이션
summary = client.identify(
    "Bi2O3-V2O5_400C_60min.xrdml",
    elements=["Bi", "O", "V"],
    precursors=["Bi2O3", "V2O5"],
    escalate_to_rietveld=True,
    follow_escalation=True,
)
print(summary["task_id"], summary["verdict"], summary["rwp"], summary["phases"])

# 2) 레시피 기반 배치 분석 + CSV 저장
recipe = load_recipe("recipe.yaml")
results = client.batch("data/*.xrdml", recipe=recipe, sequential=True, series_name="anneal")
Path("batch_summary.csv").write_text(summaries_to_csv(results), encoding="utf-8")
```

---

## 09. 개발, 검증, 정확도 벤치마크, Windows 패키징

### 9.1 UI 빌드, 단위 테스트, BGMN 점검

```powershell
# BGMN 실행파일 존재 확인 (필요 시 다운로드, 오프라인 시 --offline)
.\.venv\Scripts\python.exe -I scripts\ensure_bgmn.py

# UI 프론트엔드 프로덕션 빌드 (Gatsby -> src\dara\server\ui\public)
Push-Location src\dara\server\ui; npm run build; Pop-Location

# 프론트엔드 단위 테스트 (Node.js 내장 테스트 러너)
node --test tests\test_*.mjs

# 백엔드 테스트 (Windows에서는 %TEMP% 권한 이슈 회피를 위해 --basetemp 지정 권장)
.\.venv\Scripts\pytest.exe --basetemp=C:\Temp\dara_pytest tests\test_client_and_cli.py tests\test_structure_library.py tests\test_report.py
```

### 9.2 정확도 벤치마크 (`scripts\run_benchmark.py`)

```powershell
.\.venv\Scripts\python.exe scripts\run_benchmark.py validate-gt
.\.venv\Scripts\python.exe scripts\run_benchmark.py run --set pairwise --ids "^Bi2O3" --limit 1
.\.venv\Scripts\python.exe scripts\run_benchmark.py score --from-run benchmarks\latest --write
.\.venv\Scripts\python.exe scripts\run_benchmark.py compare benchmarks\baseline benchmarks\round2
```

### 9.3 Windows 인스톨러 빌드 및 무인 설치 스위치

```powershell
# 기존 bundled runtime(dist\DARA\python)을 재사용하여 빠르게 인스톨러 빌드
powershell -NoProfile -ExecutionPolicy Bypass -File packaging\build_dist.ps1 -ReuseRuntime

# 전체 새로 빌드 / dist\DARA 까지만 빌드(-SkipInstaller)
powershell -NoProfile -ExecutionPolicy Bypass -File packaging\build_dist.ps1
powershell -NoProfile -ExecutionPolicy Bypass -File packaging\build_dist.ps1 -SkipInstaller

# 무인 설치 예시 (기본: xrd PATH 자동 등록 포함)
Start-Process .\dist\DARA-Setup-1.3.23.exe -ArgumentList "/VERYSILENT","/SUPPRESSMSGBOXES","/NORESTART","/CLOSEAPPLICATIONS","/NOLIBRARY" -Wait
Start-Process .\dist\DARA-Setup-1.3.23.exe -ArgumentList "/VERYSILENT","/NORESTART","/ESSENTIALS" -Wait
Start-Process .\dist\DARA-Setup-1.3.23.exe -ArgumentList "/VERYSILENT","/NORESTART","/LIBRARY","/LIBRARYELEMENTS=Bi,V,O" -Wait

# xrd PATH 등록 제외가 필요한 경우: /MERGETASKS="!addtopath"
Start-Process .\dist\DARA-Setup-1.3.23.exe -ArgumentList "/VERYSILENT","/NORESTART","/NOLIBRARY",'/MERGETASKS="!addtopath"' -Wait
```

---

## 10. 터미널 문제 해결 & 주요 경로

| 증상 / 주제 | 확인 및 해결 방법 |
| --- | --- |
| **`'xrd' 용어가 인식되지 않습니다` (`not recognized`)** | 설치 후 **새 터미널 창**을 열어 다시 시도하세요. 계속 실패하면 `where.exe xrd` 및 `[Environment]::GetEnvironmentVariable('Path', 'User')`에 `%LOCALAPPDATA%\Programs\DARA\bin`이 들어 있는지 확인하고, 없으면 **1.2절 방법 A**로 등록하세요. |
| **`401 Invalid or missing API token`** | 원격 서버에 `DARA_API_TOKEN`이 설정된 상태입니다. 클라이언트에도 동일한 `--token` 또는 `$env:DARA_API_TOKEN`을 지정하세요. |
| **`400 MP_API_KEY is not set`** | `--cod-only`(또는 `--no-mp`) 플래그를 추가하거나 서버에 `MP_API_KEY`를 설정하세요. |
| **`Bruker RAW4 / RAW1 ... not yet supported`** | 장비 SW에서 `.brml` 또는 `.xy/.xye`로 자동 내보내도록 설정하세요. |
| **`Cannot connect to DARA server at http://127.0.0.1:8898. Launch DARA Desktop or run 'xrd server' first.` (`Connection refused`)** | `DARA.exe`, `START.cmd`, 또는 `xrd server`가 실행 중인지 확인하세요(2.1-2.2절 참고). `xrd --help`, `xrd library`, 로컬 `xrd profiles`는 서버 없이 오프라인으로도 동작합니다. 다른 포트를 쓴다면 `--server http://127.0.0.1:<포트>` 또는 `$env:DARA_SERVER_URL`을 지정하세요. |
| **PowerShell 5.1에서 `&&` 문법 오류** | Windows PowerShell 5.1은 `&&`를 지원하지 않습니다. 세미콜론 `;`으로 연결하고 `$LASTEXITCODE`를 확인하세요. |
| **`pytest` `[WinError 5]` 액세스 거부** | `--basetemp=<쓰기 가능한 임시 폴더>` 옵션을 함께 전달하세요. |
| **데이터베이스 및 로그 위치** | 분석 DB/작업 체크포인트: `%USERPROFILE%\.dara-server` / 구조 라이브러리 캐시 및 CLI 기본값: `%USERPROFILE%\.dara` (`cli-defaults.json`) / 런처 로그: `<repo>\artifacts\launcher` 또는 `%LOCALAPPDATA%\DARA\logs` |
