# Codex Alpha Engine 보관본

Windows에서 [Start.cmd](Start.cmd)를 두 번 클릭해 서버를 시작한 후 [이전 연구 대시보드](http://127.0.0.1:47835/alpha)를 여세요. 기본 화면은 [Codex Risk Network](README.md)입니다. 연구 페이지의 가격은 2025년 12월 31일 마지막 4시간봉 종가입니다. 새로고침하면 BTC 기본 설정으로 돌아갑니다. 새로 시작한 서버는 실행 창에서 Ctrl+C로 종료할 수 있습니다. 같은 포트에 이 앱이 실행 중이면 기존 서버를 엽니다.

- 기존 Twin Studio와 다른 폴더, 다른 포트를 사용합니다. 압축을 풀어 옮긴 경우 Python 3.10 이상이 PATH에 있으면 기본 화면과 모의 거래가 작동합니다. 인터넷, 거래소 키, Codex 로그인이 필요하지 않습니다.
- 자료는 과거 가격과 정산 기록입니다. 실시간 시세나 거래소 계정에 연결하지 않습니다. 실제 주문을 전송하는 기능이 없습니다. 과거 성과는 미래 수익을 보장하지 않습니다.
- 이 PC에는 프로젝트 전용 Python 3.12.16 환경에 Freqtrade 2026.11과 VectorBT 1.2.2를 설치했습니다. ZIP은 별도 환경 없이 볼 수 있도록 계산 기록과 데이터, 글꼴, 스크립트를 포함합니다. 가상환경, 패키지 캐시, 월별 원본 ZIP은 제외했습니다.

## 첫 실행에서 확인할 내용

1. 상단 **Codex 검토**에서 BTC 사례의 연구자, 반론 검토자, 위험 검토자 의견을 읽고 **Codex 제안으로 재계산**을 누릅니다. 검토한 변경만 여덟 번째 후보로 추가됩니다. 결과가 저장 기록과 일치해야 열립니다.
2. **백테스트 결과**에서 검증과 최종 구간의 수익률을 구분하고, 비용 스트레스와 체결별 손익을 살펴봅니다. 아래에서 JSON 또는 CSV로 내려받습니다. 제안 적용 중에는 같은 버튼에서 **기본 전략으로 복귀**할 수 있습니다.
3. **모의 거래 재생**에서 재생, 한 봉 이동, 속도 선택, 시점 이동을 사용할 수 있습니다. 각 시점까지의 자료로 포지션을 다시 계산합니다. 보유 상태로 끝나면 마지막 종가로 평가합니다. 백테스트는 마지막 종가에서 비용을 적용해 매도를 가정하므로 미청산분이 있을 때 두 값은 다를 수 있습니다.
4. 왼쪽 **시세**에서 거래쌍을 선택합니다. **차트**는 최근 14일 4시간봉, **전략 비교**는 검증 구간의 결과입니다. 로그 행을 누르면 변경 규칙과 채택 또는 복원 사유가 나옵니다. 위쪽 7개 모듈 번호와 아래 후보 실험 번호는 별개입니다.
5. 중앙의 네트워크는 드래그로 회전합니다. 번호나 카드를 누르면 각 기능이 열립니다. Windows의 동작 줄이기가 켜져 있으면 네트워크 위 ▶를 눌러 회전을 시작하세요. 점과 선은 역할을 구분하는 그래픽입니다. 실제 체결 수와 주문 흐름은 표에 표시됩니다.
6. 우측 상단 조절 버튼에서 초기 자금, 수수료, 슬리피지, 투입 비율, 손절과 손실 한도를 바꿀 수 있습니다. 종목과 설정을 변경하면 기본 후보군을 다시 평가합니다. 사용자 설정은 현재 탭에서만 유지합니다.

## 원본에서 확인한 범위

[릴스](https://www.instagram.com/reel/DgnL4mHKc2R/)와 [작성자의 고정 댓글](https://www.instagram.com/p/DgnL4mHKc2R/c/18114757580362827/)에 공개된 화면과 연구 절차를 참고했습니다. 확인한 게시물에는 원본 저장소 주소, 실제 매매 규칙, 모델의 세부 지시문, 거래 계좌 원장이 없었습니다. 이 프로젝트의 전략, 수치, 시뮬레이터와 시각화 코드는 새로 작성했습니다. 영상의 숫자를 수익으로 옮기지 않았습니다.

| 영상에서 확인한 요소 | 이 프로젝트의 구현 |
|---|---|
| 어두운 배경, 강조색, 회전 네트워크 | Codex 테마의 청색 계열, 로컬 글꼴, 3차원 좌표의 Canvas 투영 |
| 프로젝트 규칙과 역할별 지시 | [AGENTS.md](AGENTS.md), [.agents/skills/alpha-research](.agents/skills/alpha-research/SKILL.md), [.codex/agents](.codex/agents) |
| Trend CTA | 이동평균 추세와 고점 돌파, 거래량 및 변동폭 필터를 가진 현물 매수 전략 |
| Funding Carry | 2025년 USDT 무기한 선물의 8시간별 펀딩비율 분석. 선물 포지션, 헤지, 캐리 손익은 계산하지 않음 |
| Unlock Fade | 사용자가 확인한 이벤트 날짜를 넣어 전후 종가 변화 비교. 일정 자동 수집 없음 |
| Risk Gate | [risk.py](risk.py)의 독립적인 노출, 거래 빈도, 손절, 손실 제한 |
| Vol Shield | 최근 14봉의 평균 변동폭과 학습 구간에서 변동성이 가장 컸던 30일 |
| Flush Rebound | 학습 구간에서 24시간 5% 이상 급락한 뒤 다음 24시간의 수익률을 사후 비교 |
| Alpha #07 | 단일 규칙을 바꾸고 결과가 개선되지 않으면 직전 후보로 돌아가는 실험표 |

## 전략을 결정하는 방식

[engine.py](engine.py)가 시간 순으로 앞 60%를 학습 구간, 다음 20%를 검증 구간, 마지막 20%를 최종 평가 구간으로 분리합니다. 각 구간의 시작 자금은 동일하고 앞 구간 가격은 지표 준비에만 사용합니다. 마지막 구간의 첫 봉은 직전 봉의 신호로 거래할 수 있습니다. 검증과 최종 구간을 반복해서 열어보며 조건을 바꾸면 탐색 결과로 취급해야 합니다.

- 기본 전략은 12봉 평균이 48봉 평균보다 높고 종가가 12봉 평균과 직전 12봉 고점을 넘을 때 진입을 검토합니다. 직전 고점에는 현재 봉을 제외합니다. 14봉 평균 고저 변동폭 한도는 8%입니다. 추세 역전 또는 청산 평균선 하회 시 청산합니다.
- 봉 마감에 판단하고 다음 시가에 비용을 적용합니다. 편도 수수료 10bp와 불리한 방향의 슬리피지 5bp는 예시 가정입니다. 1bp는 0.01%입니다. 수수료는 진입·청산에 부과합니다. 주문 대기열, 호가 잔량, 부분 체결, 거래소별 최소 주문과 수량 절삭은 모형에 포함하지 않았습니다.
- 초기 10,000 USDT, 가용 자금의 최대 20% 투입, 한 종목에서 한 번에 포지션 1개, 포지션 손절 3%, 초기 자금 대비 누적 손실 한도 8%입니다. 손절 가격을 건너뛰는 갭은 시가에 반영하며 설정한 손실을 초과할 수 있습니다. 최대 낙폭은 봉 마감의 평가 자산으로 계산합니다.
- 100봉 안에 6회 이상 진입한 뒤 추가 신호가 들어오면 차단합니다. 학습·검증에서 진입 차단이나 손실 제한 발동, 미청산, 완료 거래 2건 미만이 있으면 탈락합니다. 적격 후보가 없을 때 기준 전략을 진단용으로 표시합니다.
- 한 번에 변수 하나를 바꿉니다. 검증 순수익률과 검증 순수익률에서 최대 낙폭을 뺀 점수가 모두 개선돼야 변경을 유지합니다. 거래 비용을 높인 검증 결과와 최종 결과는 별도로 표시합니다. 최종 평가를 보고 자동으로 이전 후보를 재선택하지 않습니다.

## Codex로 새 연구 실행

[Codex-Research.cmd](Codex-Research.cmd)를 실행하고 종목 번호를 고릅니다. 세 번의 독립적인 Codex CLI 호출에 개발 통계와 역할 지침이 전달되며 계정 사용량이 발생할 수 있습니다. 로그인 가능한 CLI가 필요합니다. 기본 대시보드와 브라우저의 재계산 버튼은 CLI를 실행하지 않습니다.

[lab.py](lab.py)는 [전략 연구자](.codex/agents/alpha-researcher.toml)의 단일 변경안을 앞 80%에서만 측정합니다. [반론 검토자](.codex/agents/alpha-critic.toml)와 [위험 검토자](.codex/agents/alpha-risk.toml)는 같은 수치 자료를 별도 세션에서 받습니다. 연구자의 설명, 서로의 의견, 코드의 채택 판정은 제외합니다. 두 검토자가 모두 찬성해도 코드 검사와 비용 스트레스가 실패하면 변경을 버립니다. 결정 후 최종 구간을 평가하고 `results/<종목>/`에 새 JSON을 남깁니다. 위험 제한은 모델이 바꿀 수 없습니다.

```powershell
python.exe -B lab.py develop BTCUSDT
python.exe -B lab.py run BTCUSDT
python.exe -B lab.py run BTCUSDT --default-effort
```

첫 줄은 오프라인으로 개발 구간만 출력합니다. 다음 두 줄은 각각 별도 연구를 실행합니다. 기본 요청은 `xhigh`이며 모델이 지원하지 않으면 마지막 명령을 사용합니다. 이 PC에서는 설치된 CLI의 옵션과 응답 처리를 확인했습니다. 별도 CLI 계정으로 모델 세 번을 호출하는 과정은 모의 응답으로 시험했습니다. 포함된 [BTC 사례](results/BTCUSDT/2026-12-12T175243.906544Z.json)는 이 프로젝트를 만든 Codex 대화 안에서 세 개의 독립 에이전트가 개발 통계를 읽고 반환한 의견을 Python 판정 코드에 입력한 결과입니다.

## 자료와 검증

[Binance 공식 공개 자료](https://github.com/binance/binance-public-data)에서 [현물 4시간봉](https://data.binance.vision/?prefix=data/spot/monthly/klines/BTCUSDT/4h/)과 [선물 펀딩비율](https://data.binance.vision/?prefix=data/futures/um/monthly/fundingRate/BTCUSDT/)을 가져왔습니다. 현물은 2022~2025년 6종목 52,596봉, 펀딩비율은 2025년 6,570건입니다. 원본 ZIP 360개를 각 공개 SHA-256과 대조했습니다. [현물 검증 기록](data/manifest.json)과 [펀딩 검증 기록](data/funding/manifest.json)에 근거를 보관합니다. 아래 두 `update` 명령은 고정된 조사 기간만 다시 받습니다.

```powershell
python.exe -B market.py verify
python.exe -B funding.py verify
python.exe -B -m unittest discover -s tests
python.exe -B market.py update --refresh
python.exe -B funding.py update --refresh
```

[Freqtrade의 IStrategy](https://www.freqtrade.io/en/stable/strategy-customization/)를 이용해 [독립된 pandas 신호 계산](strategies/CodexBreakout.py)을 실행합니다. [VectorBT의 Portfolio.from_orders](https://vectorbt.dev/api/portfolio/base/)에 Python 엔진이 만든 체결을 넣어 손익과 수수료를 재계산합니다. 이 과정은 거래소 체결 자체의 재현성을 검증하지 않습니다. [audit.py](audit.py)가 전략 파일, 설정, 데이터, 체결 기록의 지문이 일치하는 [검증 결과](reports)만 대시보드에 표시합니다.

다른 Windows PC에서 라이브러리 대조까지 다시 수행하려면 Python 3.12 환경에서 아래 첫 두 줄로 전용 환경을 준비합니다. 이 PC에서는 마지막 두 줄만 사용하면 됩니다.

```powershell
py -3.12 -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements-win.lock
.\.venv\Scripts\python.exe -B audit.py
.\.venv\Scripts\python.exe -B audit.py --symbol BTCUSDT --review
```

[기본 검증 결과와 BTC 사례](VALIDATION.md) · [Codex 프로젝트 역할 문서](https://developers.openai.com/codex/subagents/) · [로컬 스킬 문서](https://developers.openai.com/codex/skills/)
