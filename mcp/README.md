# 열린국무회의 원격 MCP 서버

Cloudflare Worker 기반 **Streamable HTTP** MCP 서버입니다.
기존 Pages 사이트(`opencabinet`)와 **분리된 Worker**로 동작해 웹 라우트를 건드리지 않습니다.

## 엔드포인트

| 경로 | 방법 | 설명 |
|------|------|------|
| `/mcp` | `POST` | MCP JSON-RPC 2.0 (`initialize`, `tools/list`, `tools/call` …) |
| `/mcp` | `GET` | 서버·코퍼스 요약 (디스커버리) |
| `/mcp` | `OPTIONS` | CORS preflight |
| `/health` | `GET` | 상태 확인 |

배포 후 URL 예: `https://opencabinet-mcp.<account>.workers.dev/mcp`

## 도구

1. **list_meetings** — 최신/기간/유형별 회의 목록
2. **search_meetings** — 키워드·부처·안건 발언 스레드 검색
3. **search_directives** — 지시사항·후속 이행 검색
4. **get_meeting_detail** — 회의 상세(요약·안건·지시·발언·AI정책)
5. **search_by_speaker** — 국무위원/발언자별 발언 이력

## 로컬

```bash
# 코퍼스 생성 (data/meetings + speakers → mcp/generated/corpus.json)
npm run mcp:corpus

# 프로토콜·툴 자동화 테스트
npm run mcp:test

# 로컬 Worker
npm run mcp:dev
# → http://localhost:8787/mcp

# 번들 드라이런
npm run mcp:dry-run
```

## 배포

```bash
npm run mcp:deploy
# 동일: wrangler deploy --config mcp/wrangler.toml
```

회의 JSON이 갱신되면 `npm run mcp:corpus` 후 재배포하세요.

## 클라이언트 연결

### Claude (Claude Code / Desktop)

```bash
claude mcp add --transport http opencabinet https://opencabinet-mcp.<account>.workers.dev/mcp
```

또는 Claude Desktop / 커스텀 커넥터에 Streamable HTTP URL을 그대로 붙여 넣습니다.

### Grok Bot

원격 MCP URL 필드에 아래를 입력합니다.

```
https://opencabinet-mcp.<account>.workers.dev/mcp
```

인증 없는 공개 읽기 전용 서버입니다 (워크숍 시연용).
