// LIFE-518 K3 — check:boundary 양성·음성 대조 묶음과 실행기.
//
// 대조 파일은 **실제 src/ 에 심지 않는다.** `src/` 를 임시 폴더로 통째 복사하고(전체 — fixture 가 아니다)
// 검사기를 그 옆 `scripts/` 에 두어 돌린다. 검사기는 자기 위치에서 APP_DIR 을 정하므로 복사본만 본다.
// 그래서 대조가 중간에 죽어도 저장소에는 남는 파일이 없다(G6). 임시 폴더는 finally 에서 지운다.
//
// 칸 하나 = 대조 파일 하나를 심고 검사기를 한 번 돌린 결과. 「잡았다」 = 그 파일이 기대 규칙으로 위반에 실렸다.
// 기준 검사기는 깨끗한 src 에서도 exit 1(오탐 7파일)이라 exit 로는 못 가른다 — 파일별 위반으로 본다.

import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

export const APP_DIR = path.dirname(path.dirname(path.dirname(fileURLToPath(import.meta.url))))

const R = 'src/renderer/src/boundary-probe-'
const S = 'src/shared/boundary-probe-'
const M = 'src/main/boundary-probe-'
const P = 'src/preload/boundary-probe-'

const send = (method) => `declare const socket: { write(line: string): void }\nexport const probe = (): void => socket.write(JSON.stringify({ id: 1, method: ${method}, params: { tabId: 'x', title: 'y' } }) + '\\n')\n`
const jsonFrame = (frame) => `export const frame = ${frame}\n`

/**
 * group: K3 소항목. expect: 기대 규칙(null = 위반 0 이어야 하는 음성 대조).
 * flip: 기준 검사기에서 잡히고 고친 검사기에서 안 잡히는 것이 **허용된** 칸 — 01-criteria K3ⓔ 정의 ①·② 뿐.
 * knownMiss: **알려진 미검출**(LIFE-577 fix3 R3-N1 · fix4 R4-A3) — `expect` 는 옳은 기대(위반)를 그대로 두고, 칸의 상태는 통과도 실패도 아닌
 *   `known-miss` 다(`cellState`). `cellOk` 는 이 칸을 참으로 돌려주지 않는다 — 통과 수에 섞이지 않는다. 검사기가 정상 완료(exit 0·1 + 보고서)하고
 *   안 잡았을 때만 `known-miss`, 실행 오류(보고서 없음·다른 exit)거나 잡게 되면 `fail`(표시를 걷어 낼 때).
 *   모바일 면제는 리터럴의 **구문 위치**만 본다 — 문장 간 값 흐름(`msg.type` 을 다른 문장에서 `method` 로 쓰기 등)은 추적하지 않는다.
 */
export const PROBES = [
  // ⓐ 액션 id 와 겹치는 실제 herdr 메서드 `tab.rename` 을 요청 envelope 위치에 — 네 구역 × 두 꼴
  { id: 'a-renderer-obj', group: 'ⓐ', expect: 'R4-wire-leak', file: `${R}a-obj.ts`, source: send("'tab.rename'") },
  { id: 'a-renderer-json', group: 'ⓐ', expect: 'R4-wire-leak', file: `${R}a-json.ts`, source: jsonFrame(`'{"id":1,"method":"tab.rename","params":{}}'`) },
  { id: 'a-shared-obj', group: 'ⓐ', expect: 'R4-wire-leak', file: `${S}a-obj.ts`, source: send("'tab.rename'") },
  { id: 'a-shared-json', group: 'ⓐ', expect: 'R4-wire-leak', file: `${S}a-json.ts`, source: jsonFrame(`'{"id":1,"method":"tab.rename","params":{}}'`) },
  { id: 'a-main-obj', group: 'ⓐ', expect: 'R4-wire-leak', file: `${M}a-obj.ts`, source: send("'tab.rename'") },
  { id: 'a-main-json', group: 'ⓐ', expect: 'R4-wire-leak', file: `${M}a-json.ts`, source: jsonFrame(`'{"id":1,"method":"tab.rename","params":{}}'`) },
  { id: 'a-preload-obj', group: 'ⓐ', expect: 'R4-wire-leak', file: `${P}a-obj.ts`, source: send("'tab.rename'") },
  { id: 'a-preload-json', group: 'ⓐ', expect: 'R4-wire-leak', file: `${P}a-json.ts`, source: jsonFrame(`'{"id":1,"method":"tab.rename","params":{}}'`) },
  // ⓐ envelope 꼴 변형
  { id: 'a-quoted-key', group: 'ⓐ', expect: 'R4-wire-leak', file: `${R}a-quoted-key.ts`, source: 'export const frame = { "id": 1, "method": "tab.rename", "params": {} }\n' },
  { id: 'a-json-spaced', group: 'ⓐ', expect: 'R4-wire-leak', file: `${R}a-json-spaced.ts`, source: jsonFrame(`'{ "id": 1, "method": "tab.rename" }'`) },
  { id: 'a-json-escaped', group: 'ⓐ', expect: 'R4-wire-leak', file: `${R}a-json-escaped.ts`, source: jsonFrame('"{\\"id\\":1,\\"method\\":\\"tab.rename\\"}"') },
  { id: 'a-assign', group: 'ⓐ', expect: 'R4-wire-leak', file: `${R}a-assign.ts`, source: "const msg: { method?: string } = {}\nmsg.method = 'tab.rename'\nexport const probe = msg\n" },
  { id: 'a-compare', group: 'ⓐ', expect: 'R4-wire-leak', file: `${R}a-compare.ts`, source: "export const probe = (frame: { method: string }): boolean => frame.method === 'tab.rename'\n" },
  { id: 'a-const-name', group: 'ⓐ', expect: 'R4-wire-leak', file: `${R}a-const-name.ts`, source: "export const RENAME_METHOD = 'tab.rename'\n" },
  { id: 'a-action-not-herdr', group: 'ⓐ', expect: 'R4-wire-leak', file: `${R}a-action-not-herdr.ts`, source: send("'tab.cycle'") },
  { id: 'a-workspace-rename', group: 'ⓐ', expect: 'R4-wire-leak', file: `${M}a-workspace-rename.ts`, source: send("'workspace.rename'") },

  // ⓐ fix1 (R1-claude-01) — envelope 값이 리터럴 바로가 아니라 같은 식 안에서 method 와 묶인 꼴. 기준은 토큰만 봐서 잡던 꼴이다
  { id: 'a1-nullish', group: 'ⓐ', expect: 'R4-wire-leak', file: `${R}a1-nullish.ts`, source: "declare const x: string | undefined\nexport const probe = { method: x ?? 'tab.rename' }\n" },
  { id: 'a1-paren', group: 'ⓐ', expect: 'R4-wire-leak', file: `${R}a1-paren.ts`, source: "export const probe = { method: ('tab.rename') }\n" },
  { id: 'a1-template', group: 'ⓐ', expect: 'R4-wire-leak', file: `${R}a1-template.ts`, source: "export const probe = { method: `${'tab.rename'}` }\n" },
  { id: 'a1-helper', group: 'ⓐ', expect: 'R4-wire-leak', file: `${S}a1-helper.ts`, source: "declare function pick(m: string): string\nexport const probe = { method: pick('workspace.rename') }\n" },
  { id: 'a1-ternary', group: 'ⓐ', expect: 'R4-wire-leak', file: `${M}a1-ternary.ts`, source: "declare const c: boolean\nexport const probe = { method: c ? 'tab.cycle' : 'tab.rename' }\n" },
  { id: 'a1-ternary-multiline', group: 'ⓐ', expect: 'R4-wire-leak', file: `${P}a1-ternary-ml.ts`, source: "declare const c: boolean\nexport const probe = {\n  id: 1,\n  method: c\n    ? 'tab.cycle'\n    : 'workspace.rename',\n}\n" },
  { id: 'a1-concat', group: 'ⓐ', expect: 'R4-wire-leak', file: `${R}a1-concat.ts`, source: "export const probe = { method: '' + 'tab.rename' }\n" },
  { id: 'a1-yoda', group: 'ⓐ', expect: 'R4-wire-leak', file: `${R}a1-yoda.ts`, source: "export const probe = (frame: { method: string }): boolean => 'tab.rename' === frame.method\n" },
  { id: 'a1-includes', group: 'ⓐ', expect: 'R4-wire-leak', file: `${R}a1-includes.ts`, source: "export const probe = (msg: { method: string }): boolean => ['tab.rename', 'tab.cycle'].includes(msg.method)\n" },
  { id: 'a1-switch-case', group: 'ⓐ', expect: 'R4-wire-leak', file: `${M}a1-switch.ts`, source: "export const probe = (frame: { method: string }): number => {\n  switch (frame.method) {\n    case 'tab.rename':\n      return 1\n    default:\n      return 0\n  }\n}\n" },
  // fix1 조사(bypass-scan)에서 찾아 고친 두 꼴 — 템플릿 안 JSON 보간 · 식 몸체 화살표
  { id: 'a1-template-json', group: 'ⓐ', expect: 'R4-wire-leak', file: `${R}a1-template-json.ts`, source: "export const probe = JSON.parse(`{\"method\":\"${'tab.rename'}\"}`)\n" },
  { id: 'a1-arrow-block', group: 'ⓐ', expect: 'R4-wire-leak', file: `${M}a1-arrow-block.ts`, source: "export const probe = { method: (() => {\n  return 'tab.rename'\n})() }\n" },
  { id: 'a1-arrow-expr', group: 'ⓐ', expect: 'R4-wire-leak', file: `${R}a1-arrow-expr.ts`, source: "export const probe = { method: (() => 'tab.rename')() }\n" },
  // fix2 (R2-claude-02) — method 이름에 **직접** 묶인 부모 종류(리뷰어 cells1 m1·m4·m5·m7·m18·m19·m20·m29 계열)
  { id: 'a2-enum', group: 'ⓐ', expect: 'R4-wire-leak', file: `${S}a2-enum.ts`, source: "export enum HerdrMethod {\n  Rename = 'tab.rename',\n  Cycle = 'tab.cycle',\n}\n" },
  { id: 'a2-callee', group: 'ⓐ', expect: 'R4-wire-leak', file: `${R}a2-callee.ts`, source: "declare function callMethod(m: string): void\ncallMethod('tab.rename')\n" },
  { id: 'a2-callee-for', group: 'ⓐ', expect: 'R4-wire-leak', file: `${M}a2-callee-for.ts`, source: "declare function methodFor(x: string): string\nexport const probe = { m: methodFor('tab.rename') }\n" },
  { id: 'a2-param-default', group: 'ⓐ', expect: 'R4-wire-leak', file: `${R}a2-param-default.ts`, source: "export const probe = (method: string = 'tab.rename'): string => method\n" },
  { id: 'a2-jsx-attr', group: 'ⓐ', expect: 'R4-wire-leak', file: `${R}a2-jsx-attr.tsx`, source: "declare const Req: (p: { method: string }) => null\nexport const probe = <Req method={'tab.rename'} />\n" },
  { id: 'a2-jsx-attr-str', group: 'ⓐ', expect: 'R4-wire-leak', file: `${R}a2-jsx-attr-str.tsx`, source: "declare const Req: (p: { method: string }) => null\nexport const probe = <Req method=\"tab.rename\" />\n" },
  { id: 'a2-getter', group: 'ⓐ', expect: 'R4-wire-leak', file: `${P}a2-getter.ts`, source: "export class Probe {\n  get method(): string {\n    return 'tab.rename'\n  }\n}\n" },
  { id: 'a2-fn-decl-return', group: 'ⓐ', expect: 'R4-wire-leak', file: `${M}a2-fn-return.ts`, source: "export function method(): string {\n  return 'tab.rename'\n}\n" },
  { id: 'a2-obj-method', group: 'ⓐ', expect: 'R4-wire-leak', file: `${R}a2-obj-method.ts`, source: "export const probe = { method() { return 'tab.rename' } }\n" },
  { id: 'a2-type-alias-union', group: 'ⓐ', expect: 'R4-wire-leak', file: `${S}a2-type-alias.ts`, source: "export type HerdrMethod = 'corral.x' | 'tab.rename'\n" },
  // 글자 규칙만 잡는 자리(타입 표기) — 글자 창(80자) 축소 변이를 죽인다. fix2 부터 문자열 안 JSON 은 fail-closed 가 잡아 a1-json-wide 로는 못 가른다
  { id: 'a2-type-annot-wide', group: 'ⓐ', expect: 'R4-wire-leak', file: `${R}a2-type-annot-wide.ts`, source: `export declare let method:${' '.repeat(40)}'tab.rename'\n` },
  // R2-claude-03 M-l — function 식(화살표 아님)에서도 다시 올라간다
  { id: 'a2-fn-expr-iife', group: 'ⓐ', expect: 'R4-wire-leak', file: `${R}a2-fn-expr-iife.ts`, source: "export const probe = { method: (function () { return 'tab.rename' })() }\n" },
  // R2-claude-01 M-f — 주석 제거가 JSX 텍스트의 `//` 를 먹어 파싱이 깨진 파일: 판정할 수 없으면 면제하지 않는다(fail-closed)
  { id: 'a2-jsx-text-slash', group: 'ⓐ', expect: 'R4-wire-leak', file: `${R}a2-jsx-text-slash.tsx`, source: "export const el = <p>see http://x.y</p>\ndeclare function id(x: string): string\nexport const probe = { method: id('tab.rename') }\n" },
  // fix3 (R3-claude-01) — 더 긴 문자열 **안**이라도 envelope 글자 규칙에 걸리면 잡는다(키 순서가 바뀐 JSON 포함)
  { id: 'a3-json-params-first', group: 'ⓐ', expect: 'R4-wire-leak', file: `${S}a3-json-params.ts`, source: jsonFrame(`'{"params":{},"method":"tab.rename"}'`) },
  // fix4 (R4-claude-01) — 리터럴이 직접 인자이고 형제 인자가 method 를 말하는 비교 꼴(리뷰어 leak2 A01~A04 · 코디 c92)
  { id: 'a4-assert-equal', group: 'ⓐ', expect: 'R4-wire-leak', file: `${M}a4-assert-equal.ts`, source: "declare const assert: { equal(a: unknown, b: unknown): void }\ndeclare const frame: { method: string }\nassert.equal(frame.method, 'tab.rename')\n" },
  { id: 'a4-same-reversed', group: 'ⓐ', expect: 'R4-wire-leak', file: `${R}a4-same-reversed.ts`, source: "declare function same(a: unknown, b: unknown): boolean\ndeclare const frame: { method: string }\nexport const ok = same('tab.rename', frame.method)\n" },
  { id: 'a4-object-is', group: 'ⓐ', expect: 'R4-wire-leak', file: `${S}a4-object-is.ts`, source: "declare const frame: { method: string }\nexport const ok = Object.is(frame.method, 'tab.rename')\n" },
  // fix4 (R4-claude-06) — 칸이 안 지키던 분기(리뷰어 원문) + `!=` 전용 칸
  { id: 'a4-neq-strict', group: 'ⓐ', expect: 'R4-wire-leak', file: `${R}a4-neq-strict.ts`, source: "export const probe = (f: { method: string }): boolean => 'tab.rename' !== f.method\n" },
  { id: 'a4-eq-loose', group: 'ⓐ', expect: 'R4-wire-leak', file: `${R}a4-eq-loose.ts`, source: "export const probe = (f: { method: string }): boolean => 'tab.rename' == f.method\n" },
  { id: 'a4-neq-loose', group: 'ⓐ', expect: 'R4-wire-leak', file: `${R}a4-neq-loose.ts`, source: "export const probe = (f: { method: string }): boolean => 'tab.rename' != f.method\n" },
  { id: 'a4-or-assign', group: 'ⓐ', expect: 'R4-wire-leak', file: `${M}a4-or-assign.ts`, source: "export const probe = (f: { method?: string }): void => {\n  f.method ||= 'tab.rename'\n}\n" },
  { id: 'a4-assign-ternary', group: 'ⓐ', expect: 'R4-wire-leak', file: `${M}a4-assign-ternary.ts`, source: "declare const c: boolean\nlet method = ''\nmethod = c ? 'tab.rename' : 'x'\nexport const probe = method\n" },
  { id: 'a4-var-methods-array', group: 'ⓐ', expect: 'R4-wire-leak', file: `${S}a4-var-methods.ts`, source: "export const methods = ['tab.rename', 'tab.cycle']\n" },
  { id: 'a4-var-methods-object', group: 'ⓐ', expect: 'R4-wire-leak', file: `${S}a4-var-methods-obj.ts`, source: "export const METHODS = { rename: 'tab.rename' }\n" },
  { id: 'a4-class-prop-methods', group: 'ⓐ', expect: 'R4-wire-leak', file: `${P}a4-class-prop.ts`, source: "export class Probe {\n  methods = ['tab.rename']\n}\n" },
  // R1-claude-04 — envelope 글자 창(80자) 축소 변이를 죽인다: 문자열 안 JSON 은 AST 로 못 보고 글자로만 본다
  { id: 'a1-json-wide', group: 'ⓐ', expect: 'R4-wire-leak', file: `${R}a1-json-wide.ts`, source: jsonFrame(`'{"id":1,"method":${' '.repeat(40)}"tab.rename"}'`) },

  // ⓑ 액션 id 가 아닌 메서드 꼴 문자열 — 아무 위치에나
  { id: 'b-pane-split-const', group: 'ⓑ', expect: 'R4-wire-leak', file: `${R}b-pane-split.ts`, source: "export const probe = 'pane.split'\n" },
  { id: 'b-workspace-list-arg', group: 'ⓑ', expect: 'R4-wire-leak', file: `${S}b-workspace-list.ts`, source: "declare function request(sock: unknown, method: string): void\nexport const probe = (sock: unknown): void => request(sock, 'workspace.list')\n" },
  { id: 'b-session-snapshot-key', group: 'ⓑ', expect: 'R4-wire-leak', file: `${P}b-session-snapshot.ts`, source: "export const probe = { 'session.snapshot': 1 }\n" },
  { id: 'b-ping-compare', group: 'ⓑ', expect: 'R4-wire-leak', file: `${M}b-ping.ts`, source: "export const probe = (m: string): boolean => m === 'ping'\n" },
  { id: 'b-focus-direction', group: 'ⓑ', expect: 'R4-wire-leak', file: `${R}b-focus-direction.ts`, source: "export const probe = { kind: 'pane.focus_direction' }\n" },
  { id: 'b-log-real-method', group: 'ⓑ', expect: 'R4-wire-leak', file: `${M}b-log-real.ts`, source: "import { log } from './log.js'\nlog('worktree.list', {})\nlog('pane.split', {})\n" },
  { id: 'b-local-log', group: 'ⓑ', expect: 'R4-wire-leak', file: `${M}b-local-log.ts`, source: "const log = (tag: string): string => tag\nexport const probe = log('worktree.changed')\n" },
  { id: 'b-log-second-arg', group: 'ⓑ', expect: 'R4-wire-leak', file: `${M}b-log-second.ts`, source: "import { log } from './log.js'\nlog('probe.tag', { method: 'tab.create' })\n" },
  { id: 'b-renderer-log', group: 'ⓑ', expect: 'R4-wire-leak', file: `${R}b-renderer-log.ts`, source: "declare function log(tag: string): void\nlog('worktree.changed')\n" },
  // R1-claude-04 — 로그 면제의 zone 조건·lookbehind 를 각각 죽인다
  { id: 'b-renderer-main-log', group: 'ⓑ', expect: 'R4-wire-leak', file: `${R}b-renderer-main-log.ts`, source: "import { log } from '../../main/log.js'\nlog('worktree.changed', {})\n" },
  { id: 'b-console-log', group: 'ⓑ', expect: 'R4-wire-leak', file: `${M}b-console-log.ts`, source: "import { log } from './log.js'\nlog('probe.tag', {})\nconsole.log('worktree.changed')\n" },
  // R1-claude-05 — ACTIONS 안 **주석** 의 `id:` 는 어휘가 아니다. 주석에 `pane.split` 을 심고, 다른 파일의 envelope 밖 `pane.split` 이 그대로 잡히는지
  { id: 'b-vocab-comment', group: 'ⓑ', expect: 'R4-wire-leak', file: `${R}b-vocab-comment.ts`, source: "export const probe = { kind: 'pane.split' }\n", patch: { file: 'src/shared/keybindings.ts', find: 'export const ACTIONS = [\n', replace: "export const ACTIONS = [\n  // { id: 'pane.split', group: '전역', title: 'x', defaultBinding: [], bindingVariants: [], variants: [] },\n" } },

  // ⓒ 따옴표 3종 · 템플릿 `${…}`
  { id: 'c-double', group: 'ⓒ', expect: 'R4-wire-leak', file: `${R}c-double.ts`, source: 'export const probe = "pane.list"\n' },
  { id: 'c-backtick', group: 'ⓒ', expect: 'R4-wire-leak', file: `${R}c-backtick.ts`, source: 'export const probe = `pane.list`\n' },
  { id: 'c-template-inner', group: 'ⓒ', expect: 'R4-wire-leak', file: `${R}c-template.ts`, source: "const f = (m: string): string => m\nexport const probe = `x ${f('workspace.list')} y`\n" },
  { id: 'c-template-envelope', group: 'ⓒ', expect: 'R4-wire-leak', file: `${R}c-template-env.ts`, source: "export const probe = `${JSON.stringify({ method: `tab.rename` })}\\n`\n" },
  // R1-claude-03 — 닫는 따옴표 앞 `\\` 허용이 이스케이프 따옴표 속 이름을 새로 잡는다(엄격 방향 — 기준은 못 잡음)
  { id: 'c-escaped-quote', group: 'ⓒ', expect: 'R4-wire-leak', file: `${R}c-escaped-quote.ts`, source: "export const probe = 'say \\'pane.list\\' now'\n" },
  { id: 'c-backtick-envelope', group: 'ⓒ', expect: 'R4-wire-leak', file: `${P}c-backtick-env.ts`, source: 'export const probe = { method: `tab.rename` }\n' },

  // ⓓ 필드·이벤트·envelope 지문, R1·R2·R3 (LIFE-351 관문 `m1-boundary.mjs` 와 같은 깊이)
  { id: 'd-field', group: 'ⓓ', expect: 'R4-wire-leak', file: `${R}d-field.ts`, source: "export const probe = (row: Record<string, unknown>): unknown => row['open_workspace_id']\n" },
  { id: 'd-field-template', group: 'ⓓ', expect: 'R4-wire-leak', file: `${R}d-field-template.ts`, source: "const f = (x: Record<string, unknown>): unknown => x['a']\nexport const probe = `pane ${f({ pane_id: 1 })}`\n" },
  { id: 'd-event', group: 'ⓓ', expect: 'R4-wire-leak', file: `${R}d-event.ts`, source: "export const probe = (frame: { event: string }): boolean => frame.event === 'tab_moved'\n" },
  { id: 'd-envelope', group: 'ⓓ', expect: 'R4-wire-leak', file: `${M}d-envelope.ts`, source: "export const probe = { method: 'x', subscriptions: [] as string[], kind: 'events.subscribe' }\n" },
  { id: 'd-r1', group: 'ⓓ', expect: 'R1-internal', file: `${M}d-r1.ts`, source: "import { WorkspaceStore } from './adapter/internal/store.js'\nexport const probe = WorkspaceStore\n" },
  { id: 'd-r2', group: 'ⓓ', expect: 'R2-adapter', file: `${R}d-r2.ts`, source: "import { SessionLink } from '../../main/adapter/index.js'\nexport const probe = SessionLink\n" },
  { id: 'd-r3', group: 'ⓓ', expect: 'R3-shared-pure', file: `${S}d-r3.ts`, source: "import { log } from '../main/log.js'\nexport const probe = log\n" },

  // IPC 표면 (01-criteria 기준 정정 Q1) — preload/index.ts 에 import 한 줄을 **덧붙인다**(mode append, 끝나면 원문 복원).
  // R1~R3 는 preload → main 비어댑터·renderer import 를 안 본다 — 이 조건이 유일한 가드다.
  { id: 'i-preload-main', group: 'IPC', expect: 'IPC', mode: 'append', file: 'src/preload/index.ts', source: "\nimport { log as boundaryProbeLog } from '../main/log.js'\nexport const boundaryProbe = boundaryProbeLog\n" },
  { id: 'i-preload-renderer', group: 'IPC', expect: 'IPC', mode: 'append', file: 'src/preload/index.ts', source: "\nimport App from '../renderer/src/App.js'\nexport const boundaryProbe = App\n" },
  { id: 'i-preload-shared-sibling', group: 'IPC', expect: 'IPC', mode: 'append', file: 'src/preload/index.ts', source: "\nimport type { X as BoundaryProbeX } from '../shared-x/types.js'\nexport type BoundaryProbe = BoundaryProbeX\n" },
  { id: 'i-preload-fake-shared-types', group: 'IPC', expect: 'IPC', mode: 'append', file: 'src/preload/index.ts', source: "\nimport type { X as BoundaryProbeX } from '../main/shared/types.js'\nexport type BoundaryProbe = BoundaryProbeX\n" },

  // ⓔ 음성 대조 — 원래 7파일의 꼴. 기준은 잡고 고친 쪽은 위반 0 이어야 한다
  { id: 'e-action-table', expectComment: [], group: 'ⓔ', expect: null, flip: 'ⓔ①', file: `${S}e-action-table.ts`, source: "export const TABLE = [\n  { id: 'tab.rename', title: 'a' },\n  { id: 'workspace.delete', title: 'b' },\n  { id: 'tab.selectByIndex', title: 'c' },\n] as const\n" },
  { id: 'e-binding-label', expectComment: [], group: 'ⓔ', expect: null, flip: 'ⓔ①', file: `${R}e-binding-label.tsx`, source: "declare function bindingLabel(id: string): string\nexport const Item = (): string => `이름 바꾸기 ${bindingLabel('tab.rename')}`\n" },
  { id: 'e-keyed-object', expectComment: [], group: 'ⓔ', expect: null, flip: 'ⓔ①', file: `${R}e-keyed-object.ts`, source: "export const handlers: Record<string, () => void> = {\n  'workspace.rename': () => {},\n  'tab.reopenClosed': () => {},\n  'tab.cycle': () => {},\n}\n" },
  { id: 'e-test-expect', expectComment: [], group: 'ⓔ', expect: null, flip: 'ⓔ①', file: `${M}e-test-expect.ts`, source: "declare const expect: (v: unknown) => { toBe(x: unknown): void }\nexport const probe = (v: string): void => expect(v).toBe(\"tab.selectByIndex\")\n" },
  { id: 'e-log-tag', expectComment: [], group: 'ⓔ', expect: null, flip: 'ⓔ②', file: `${M}e-log-tag.ts`, source: "import { log } from './log.js'\nlog('worktree.changed', { roots: 1 })\nexport const probe = (count: number): void => log('worktree.poll_roots', { count })\n" },

  // fix1 — 함수 식 너머로 올라가는 판정이 테스트 이름 같은 **문장 꼴 문자열**을 method 로 읽지 않는다
  { id: 'e-test-name-method', expectComment: [], group: 'ⓔ', expect: null, flip: 'ⓔ①', file: `${M}e-test-name.ts`, source: "declare function it(name: string, fn: () => void): void\ndeclare const expect: (v: unknown) => { toBe(x: unknown): void }\nit('method 를 보여 준다', () => expect('x').toBe('tab.rename'))\n" },
  // 파싱 오류 파일 — 리터럴은 찾지만 AST 가 method 와의 묶음을 잃는다. parseDiagnostics 검사(fail-closed)가 지킨다
  { id: 'a2-parse-error', group: 'ⓐ', expect: 'R4-wire-leak', file: `${R}a2-parse-error.ts`, source: "declare function pick(x: string): string\nexport const probe = { method: }\npick('tab.rename') }\n" },
  // fix2 — 콜백 **문장** 안의 액션 id 는 그 콜백을 받는 호출의 다른 인자가 method 를 말해도 envelope 가 아니다(반환 자리만 올라간다).
  // R2-claude-03 M-c(문장 경계를 파일만으로) 를 죽인다. 리뷰어 cells2 f4·f12
  { id: 'e-callback-deps', expectComment: [], group: 'ⓔ', expect: null, flip: 'ⓔ①', file: `${R}e-callback-deps.ts`, source: "declare function useEffect(f: () => void, deps: unknown[]): void\ndeclare function bindingLabel(id: string): string\ndeclare const method: string\nuseEffect(() => {\n  bindingLabel('tab.rename')\n}, [method])\n" },
  { id: 'e-register-callback', expectComment: [], group: 'ⓔ', expect: null, flip: 'ⓔ①', file: `${M}e-register-callback.ts`, source: "declare const spec: { method: string }\ndeclare function register(m: string, f: () => void): void\ndeclare function bindingLabel(id: string): string\nregister(spec.method, () => {\n  bindingLabel('tab.rename')\n})\n" },
  // fix2 — R2-claude-03 M-m(호출 인자 판정에 자기 인자 포함) 을 죽인다: 액션 id 와 method 가 **같은 인자 안 형제**면 묶이지 않는다
  { id: 'e-sibling-method-arg', expectComment: [], group: 'ⓔ', expect: null, flip: 'ⓔ①', file: `${R}e-sibling-method-arg.ts`, source: "declare function track(event: { id: string; method: string }): void\ntrack({ id: 'tab.rename', method: 'keyboard' })\n" },
  // fix3 (R3-claude-01) — 더 긴 글 안의 액션 id 는 글이다(리뷰어 r3-fp x3·x4·x5·x8). fix2 fail-closed 가 위반으로 만들던 꼴
  { id: 'e3-error-message', expectComment: [], group: 'ⓔ', expect: null, flip: 'ⓔ①', file: `${R}e3-error-message.ts`, source: "export const err = (): Error => new Error('unknown action \"tab.rename\"')\n" },
  { id: 'e3-json-key-fixture', expectComment: [], group: 'ⓔ', expect: null, flip: 'ⓔ①', file: `${S}e3-json-key-fixture.ts`, source: "export const fixture = '{\"tab.rename\":[\"Mod+R\"]}'\n" },
  { id: 'e3-test-title', expectComment: [], group: 'ⓔ', expect: null, flip: 'ⓔ①', file: `${M}e3-test-title.ts`, source: "declare function it(n: string, f: () => void): void\nit('binds \"tab.rename\" to Mod+R', () => {})\n" },
  { id: 'e3-template-text', expectComment: [], group: 'ⓔ', expect: null, flip: 'ⓔ①', file: `${R}e3-template-text.ts`, source: "export const msg = (): string => `단축키 \"tab.rename\" 충돌`\n" },
  // fix3 (R3-claude-02) — 비교·대입이 아닌 이항식(`&&`·`||`·`??`·`+`)과 무관한 호출 인자(의존성 배열)는 method 와 묶지 않는다(x2·x6·x9·x12)
  { id: 'e3-and-method', expectComment: [], group: 'ⓔ', expect: null, flip: 'ⓔ①', file: `${R}e3-and-method.ts`, source: "declare function isBound(id: string): boolean\ndeclare const req: { method: string }\nexport const ok = isBound('tab.rename') && req.method === 'GET'\n" },
  { id: 'e3-deps-expr-body', expectComment: [], group: 'ⓔ', expect: null, flip: 'ⓔ①', file: `${R}e3-deps-expr.ts`, source: "declare function useCallback<T>(f: T, deps: unknown[]): T\ndeclare function run(id: string): void\ndeclare const method: string\nexport const cb = useCallback(() => run('tab.rename'), [method])\n" },
  // 식 본문 ↔ 블록 본문 판정 일치 — `() => X` 와 `() => { return X }` 는 같은 판정(e-callback-deps 는 return 없는 블록)
  { id: 'e3-deps-block-return', expectComment: [], group: 'ⓔ', expect: null, flip: 'ⓔ①', file: `${R}e3-deps-block.ts`, source: "declare function useCallback<T>(f: T, deps: unknown[]): T\ndeclare function run(id: string): void\ndeclare const method: string\nexport const cb = useCallback(() => {\n  return run('tab.rename')\n}, [method])\n" },
  { id: 'e3-plus-nullish-method', expectComment: [], group: 'ⓔ', expect: null, flip: 'ⓔ①', file: `${R}e3-plus-nullish.ts`, source: "declare function bindingLabel(id: string): string\ndeclare const opts: { method?: string }\nexport const label = bindingLabel('tab.rename') + (opts.method ?? '')\n" },
  { id: 'e3-if-or-method', expectComment: [], group: 'ⓔ', expect: null, flip: 'ⓔ①', file: `${M}e3-if-or.ts`, source: "declare function isBound(id: string): boolean\ndeclare const e: { method: string }\nexport const probe = (): number => {\n  if (isBound('tab.rename') || e.method) {\n    return 1\n  }\n  return 0\n}\n" },
  // fix3 — 좁힌 호출 규칙 뒤에도 「문장 경계」·「반환 자리만」·「이름 꼴 문자열만」 을 지키는 칸(그 전엔 의존성 배열 칸이 지켰다)
  // 반환이 아닌 문장의 액션 id 는 그 함수가 method 라는 이름에 담겨도 묶지 않는다 — M-c·「반환 자리를 문장 전체로」 변이용
  { id: 'e3-method-fn-statement', expectComment: [], group: 'ⓔ', expect: null, flip: 'ⓔ①', file: `${R}e3-method-fn-stmt.ts`, source: "declare function track(id: string): void\nexport const method = (): void => {\n  track('tab.rename')\n}\n" },
  // 문장 꼴 문자열 키는 method 이름이 아니다 — 「method 언급을 글자 전체 검색으로」 변이용
  { id: 'e3-sentence-key', expectComment: [], group: 'ⓔ', expect: null, flip: 'ⓔ①', file: `${R}e3-sentence-key.ts`, source: "export const labels = { '단축키 method 설명': 'tab.rename' }\n" },
  // fix4 — 형제 인자 규칙의 제외 둘: 리터럴이 배열 리터럴 안(형제가 method 를 말해도) · 형제가 배열 리터럴(의존성 배열, 콜백 거치지 않는 직접 인자)
  { id: 'e4-literal-in-array-arg', expectComment: [], group: 'ⓔ', expect: null, flip: 'ⓔ①', file: `${R}e4-literal-in-array.ts`, source: "declare function render(ids: string[], method: string): string\ndeclare const frame: { method: string }\nexport const probe = render(['tab.rename'], frame.method)\n" },
  { id: 'e4-deps-array-direct', expectComment: [], group: 'ⓔ', expect: null, flip: 'ⓔ①', file: `${R}e4-deps-direct.ts`, source: "declare function useLabel(id: string, deps: unknown[]): string\ndeclare const method: string\nexport const probe = useLabel('tab.rename', [method])\n" },
  // fix5 (R5-claude-01·02) — 함수·객체 리터럴 형제 안 method 는 보지 않는다. 음성: 코디 c114 N1~N3 · 리뷰어 r5-fp P01·P02·P08 · 함수 식 형제(변이 지킴이)
  { id: 'e5-N1-menu-obj-sibling', expectComment: [], group: 'ⓔ', expect: null, flip: 'ⓔ①', file: `${R}e5-n1.ts`, source: "declare function addMenuItem(id: string, opts: { label: string; method: string }): void\naddMenuItem('tab.rename', { label: 'Rename', method: 'keyboard' })\n" },
  { id: 'e5-N2-handler-fn-sibling', expectComment: [], group: 'ⓔ', expect: null, flip: 'ⓔ①', file: `${R}e5-n2.ts`, source: "declare function on(id: string, f: (ctx: { method: string }) => void): void\non('tab.rename', (ctx) => { console.info(ctx.method) })\n" },
  { id: 'e5-N3-test-body', expectComment: [], group: 'ⓔ', expect: null, flip: 'ⓔ①', file: `${R}e5-n3.ts`, source: "declare function test(name: string, f: () => void): void\ndeclare const x: { method: string }\ntest('tab.rename', () => { console.info(x.method) })\n" },
  { id: 'e5-P01-track-obj-method', expectComment: [], group: 'ⓔ', expect: null, flip: 'ⓔ①', file: `${R}e5-p01.ts`, source: "declare function track(id: string, props: { method: string }): void\nexport const probe = (): void => track('tab.rename', { method: 'keyboard' })\n" },
  { id: 'e5-P02-register-handler-arrow-method', expectComment: [], group: 'ⓔ', expect: null, flip: 'ⓔ①', file: `${R}e5-p02.ts`, source: "declare function register(id: string, run: (req: { method: string }) => void): void\nexport const probe = (): void => register('tab.rename', (req) => console.info(req.method))\n" },
  { id: 'e5-P08-record-two-args-method', expectComment: [], group: 'ⓔ', expect: null, flip: 'ⓔ①', file: `${R}e5-p08.ts`, source: "declare function dispatchAction(id: string, source: { method: 'keyboard' | 'menu' }): void\nexport const probe = (): void => dispatchAction('tab.rename', { method: 'menu' })\n" },
  { id: 'e5-fn-expr-sibling', expectComment: [], group: 'ⓔ', expect: null, flip: 'ⓔ①', file: `${R}e5-fn-expr.ts`, source: "declare function on(id: string, f: (ctx: { method: string }) => void): void\non('tab.rename', function (ctx) { console.info(ctx.method) })\n" },
  // fix5 — 누출이지만 ⓔ① 사각으로 허용한 뒤집힘(리뷰어 r5-leak Q15·Q16: 함수·객체 형제 안 method — 기준은 잡음, fix3 도 놓침)
  { id: 'e5-Q15-arrow-callback-arg', expectComment: [], group: 'ⓔ', expect: null, flip: 'ⓔ①', file: `${R}e5-q15.ts`, source: "declare function req(m: string, cb: () => void): void\ndeclare const frame: { method: string }\nreq('tab.rename', () => { console.info(frame.method) })\n" },
  { id: 'e5-Q16-method-after-literal-obj', expectComment: [], group: 'ⓔ', expect: null, flip: 'ⓔ①', file: `${R}e5-q16.ts`, source: "declare function req(m: string, o: { id: number }): void\ndeclare const method: string\nreq('tab.rename', { id: 1, kind: method })\n" },
  // fix6 (R6-claude-01) — 더 긴 글 노드 안 따옴표 액션 id(JSX 텍스트 · 치환 템플릿 head/middle/tail)는 글이다. 리뷰어 r6b Y01~Y04 — 이 작업이 없앤 오탐 꼴의 회귀 핀
  { id: 'e6-Y01-jsx-text-quoted', expectComment: [], group: 'ⓔ', expect: null, flip: 'ⓔ①', file: `${R}e6-y01.tsx`, source: "export const A = () => <p>press 'tab.rename' to rename</p>\n" },
  { id: 'e6-Y02-template-head-quoted', expectComment: [], group: 'ⓔ', expect: null, flip: 'ⓔ①', file: `${R}e6-y02.ts`, source: "declare const n: number\nexport const s = `use 'tab.rename' ${n} done`\n" },
  { id: 'e6-Y03-template-middle-quoted', expectComment: [], group: 'ⓔ', expect: null, flip: 'ⓔ①', file: `${R}e6-y03.ts`, source: "declare const n: number\nexport const s = `${n} use 'tab.rename' ${n}`\n" },
  { id: 'e6-Y04-template-tail-quoted', expectComment: [], group: 'ⓔ', expect: null, flip: 'ⓔ①', file: `${R}e6-y04.ts`, source: "declare const n: number\nexport const s = `${n} use 'tab.rename'`\n" },
  // R1-claude-04 — 주석언급 칸: 주석에만 있는 토큰은 주석언급에 실리고(위반 아님), 면제된 코드 토큰(위 ⓔ 칸 expectComment [])은 실리지 않는다
  { id: 'e-comment-only', expectComment: ["'pane.split'"], group: 'ⓔ', expect: null, file: `${R}e-comment-only.ts`, source: "// 'pane.split' 은 주석에만 있다\nexport const probe = 1\n" },

  // ⓕ 행렬에 넣으라고 지정한 envelope 밖 호출 인자 — ⓔ① 에 드는 알려진 사각
  { id: 'f-request-outside', expectComment: [], group: 'ⓕ', expect: null, flip: 'ⓔ①', file: `${R}f-request-outside.ts`, source: "declare function request(sock: unknown, method: string): void\nexport const probe = (sock: unknown): void => request(sock, 'tab.rename')\n" },
  // ⓔ② 에 드는 사각 — main 로그 태그가 herdr 메서드 목록에 없는 메서드 꼴
  { id: 'f-log-unknown-method', expectComment: [], group: 'ⓕ', expect: null, flip: 'ⓔ②', file: `${M}f-log-unknown.ts`, source: "import { log } from './log.js'\nlog('pane.focus_direction', {})\n" },

  // ⓜ LIFE-577 — 모바일 프로토콜 어휘 면제(`src/main/mobile/` 안 · 어댑터 import 없음 · `CLIENT_TYPES` 어휘)만 통과, 그 밖의 `ping` 은 계속 잡는다
  // fix2 R2-A1 — 맨 상수 `'ping'` 은 type 자리로 확인할 수 없다(별칭 반례와 같은 꼴) → 위반으로 바뀐다(r1 까지 면제였다).
  { id: 'm-mobile-ping', group: 'ⓜ', expect: 'R4-wire-leak', file: 'src/main/mobile/boundary-probe-m-ping.ts', source: "export const T = 'ping'\n" },
  { id: 'm-mobile-ping-imports-adapter', group: 'ⓜ', expect: 'R4-wire-leak', file: 'src/main/mobile/boundary-probe-m-adapter.ts', source: "import '../adapter/index.js'\nexport const T = 'ping'\n" },
  { id: 'm-ping-outside-mobile', group: 'ⓜ', expect: 'R4-wire-leak', file: `${M}m-ping.ts`, source: "export const T = 'ping'\n" },
  { id: 'm-mobile-herdr-method', group: 'ⓜ', expect: 'R4-wire-leak', file: 'src/main/mobile/boundary-probe-m-herdr.ts', source: send("'workspace.rename'") },
  // ⓜ LIFE-577 fix1 (R1-A5) — 리뷰어 반례: mobile 폴더 안이어도 `method` 에 묶인 `ping`·직렬화 envelope 는 위반, `{type:'ping'}` 은 통과
  { id: 'm-mobile-explicit-envelope', group: 'ⓜ', expect: 'R4-wire-leak', file: 'src/main/mobile/boundary-probe-m-envelope.ts', source: "import net from 'node:net'\nexport function rawPing(socket: string) { const c = net.connect(socket); c.write(JSON.stringify({id: 'r1', method: 'ping'}) + '\\n'); return c }\n" },
  { id: 'm-mobile-serialized-envelope', group: 'ⓜ', expect: 'R4-wire-leak', file: 'src/main/mobile/boundary-probe-m-json.ts', source: "export const frame = '{\"id\":\"r1\",\"method\":\"ping\"}'\n" },
  { id: 'm-mobile-method-compare', group: 'ⓜ', expect: 'R4-wire-leak', file: 'src/main/mobile/boundary-probe-m-compare.ts', source: "export const probe = (frame: { method: string }): boolean => frame.method === 'ping'\n" },
  { id: 'm-mobile-type-positive', expectComment: [], group: 'ⓜ', expect: null, flip: 'LIFE-577 모바일 어휘', file: 'src/main/mobile/boundary-probe-m-type.ts', source: "export const message = {type: 'ping'}\n" },
  { id: 'm-mobile-type-compare-positive', expectComment: [], group: 'ⓜ', expect: null, flip: 'LIFE-577 모바일 어휘', file: 'src/main/mobile/boundary-probe-m-type-compare.ts', source: "export const isPing = (message: { type: string }): boolean => message.type === 'ping'\n" },
  // ⓜ LIFE-577 fix2 (R2-A1) — 면제는 **확인 가능한 type 자리만**(긍정 허용). 리뷰어 반례 4칸(함수 인자·별칭·계산 키·Map)은 위반
  { id: 'm-mobile-direct-call', group: 'ⓜ', expect: 'R4-wire-leak', file: 'src/main/mobile/boundary-probe-m-direct-call.ts', source: "import net from 'node:net'\nfunction request(c: net.Socket, m: string) { c.write(JSON.stringify({id: 'r2', method: m}) + '\\n') }\nexport function go(sock: string) { request(net.connect(sock), 'ping') }\n" },
  { id: 'm-mobile-alias', group: 'ⓜ', expect: 'R4-wire-leak', file: 'src/main/mobile/boundary-probe-m-alias.ts', source: "import net from 'node:net'\nexport function go(sock: string) { const operation = 'ping'; net.connect(sock).write(JSON.stringify({id: 'r2', method: operation}) + '\\n') }\n" },
  { id: 'm-mobile-computed', group: 'ⓜ', expect: 'R4-wire-leak', file: 'src/main/mobile/boundary-probe-m-computed.ts', source: "export const f = {['meth' + 'od']: 'ping'}\n" },
  { id: 'm-mobile-map', group: 'ⓜ', expect: 'R4-wire-leak', file: 'src/main/mobile/boundary-probe-m-map.ts', source: "export const f = new Map([['method', 'ping']])\n" },
  { id: 'm-mobile-type-switch-positive', expectComment: [], group: 'ⓜ', expect: null, flip: 'LIFE-577 모바일 어휘', file: 'src/main/mobile/boundary-probe-m-type-switch.ts', source: "export function kind(message: { type: string }): number { switch (message.type) { case 'ping': return 1; default: return 0 } }\n" },
  { id: 'm-mobile-client-types-positive', expectComment: [], group: 'ⓜ', expect: null, flip: 'LIFE-577 모바일 어휘', file: 'src/main/mobile/boundary-probe-m-client-types.ts', source: "export const CLIENT_TYPES = ['hello', 'pair', 'ping'] as const\n" },
  { id: 'm-mobile-type-literal-type-positive', expectComment: [], group: 'ⓜ', expect: null, flip: 'LIFE-577 모바일 어휘', file: 'src/main/mobile/boundary-probe-m-type-literal.ts', source: "export type Ping = { type: 'ping'; id?: string }\n" },
  // ⓜ LIFE-577 fix3 (R3-N1) — 리뷰어 r3 간접 반례: type 자리에서 허용된 값을 **다른 식에서** `method` 로 쓴다. 지금 검사기는 못 잡는다(알려진 미검출)
  // ⓟ LIFE-861 — MCP 옛 판 메서드 면제(`src/runtime/mcp/` 안 · 어댑터·node:net import 없음 · `MCP_LEGACY_METHODS` 어휘)만 통과, 그 밖의 `ping` 은 계속 잡는다
  { id: 'p-mcp-ping-method-positive', group: 'ⓟ', expect: 'R4-wire-leak', file: 'src/runtime/mcp/boundary-probe-p-ping.ts', source: "export const isPing = (message: { method: string }): boolean => message.method === 'ping'\n" },
  { id: 'p-mcp-ping-imports-adapter', group: 'ⓟ', expect: 'R4-wire-leak', file: 'src/runtime/mcp/boundary-probe-p-adapter.ts', source: "import '../../main/adapter/index.js'\nexport const T = 'ping'\n" },
  { id: 'p-mcp-ping-imports-net', group: 'ⓟ', expect: 'R4-wire-leak', file: 'src/runtime/mcp/boundary-probe-p-net.ts', source: "import net from 'node:net'\nexport function go(sock: string) { net.connect(sock).write(JSON.stringify({id: 'r1', method: 'ping'}) + '\\n') }\n" },
  { id: 'p-ping-outside-mcp', group: 'ⓟ', expect: 'R4-wire-leak', file: 'src/runtime/boundary-probe-p-ping.ts', source: "export const T = 'ping'\n" },
  { id: 'p-mcp-herdr-method', group: 'ⓟ', expect: 'R4-wire-leak', file: 'src/runtime/mcp/boundary-probe-p-herdr.ts', source: send("'workspace.rename'") },
  // ⓟ LIFE-861 fix1 A2 — 리뷰어 r1 이 심은 우회 꼴: 허용 목록 밖 import·동적 적재가 있으면 같은 폴더라도 위반
  { id: 'p-mcp-via-transport', group: 'ⓟ', expect: 'R4-wire-leak', file: 'src/runtime/mcp/boundary-probe-p-transport.ts', source: "import { localCall } from '../transport.js'\nexport const go = (sock: string) => localCall(sock, { version: 1, id: 'r1', invocation: { command: 'ping', flags: {}, args: [], cwd: '/' } })\nexport const frame = { id: 'r1', method: 'ping' }\n" },
  { id: 'p-mcp-node-http', group: 'ⓟ', expect: 'R4-wire-leak', file: 'src/runtime/mcp/boundary-probe-p-http.ts', source: "import { request } from 'node:http'\nexport function go(socketPath: string) { request({ socketPath, method: 'POST' }).end(JSON.stringify({ id: 'r1', method: 'ping' })) }\n" },
  { id: 'p-mcp-computed-import', group: 'ⓟ', expect: 'R4-wire-leak', file: 'src/runtime/mcp/boundary-probe-p-dynamic.ts', source: "export async function go(sock: string) { const net = await import('node:' + 'net'); net.connect(sock).write(JSON.stringify({ id: 'r1', method: 'ping' }) + '\\n') }\n" },
  { id: 'p-mcp-child-process', group: 'ⓟ', expect: 'R4-wire-leak', file: 'src/runtime/mcp/boundary-probe-p-child.ts', source: "import { execFileSync } from 'node:child_process'\nexport const go = () => execFileSync('herdr', ['call', 'ping'])\n" },
  { id: 'p-mcp-sibling-net', group: 'ⓟ', expect: 'R4-wire-leak', file: 'src/runtime/mcp/boundary-probe-p-sibling.ts', patch: { file: 'src/runtime/mcp/index.ts', find: "import { isRecord } from '../../shared/json.js'", replace: "import { isRecord } from '../../shared/json.js'\nimport net from 'node:net'\nexport const open = (sock: string) => net.connect(sock)" }, source: "import { open } from './index.js'\nexport const go = (sock: string) => open(sock).write(JSON.stringify({ id: 'r1', method: 'ping' }) + '\\n')\n" },
  { id: 'p-mcp-builtin-module', group: 'ⓟ', expect: 'R4-wire-leak', file: 'src/runtime/mcp/boundary-probe-p-builtin.ts', source: "export function go(sock: string) { const net = process.getBuiltinModule('node:net'); net.connect(sock).write(JSON.stringify({ id: 'r1', method: 'ping' }) + '\\n') }\n" },
  { id: 'p-mcp-allowlisted-positive', group: 'ⓟ', expect: 'R4-wire-leak', file: 'src/runtime/mcp/boundary-probe-p-allowed.ts', source: "import type { Readable } from 'node:stream'\nimport { isRecord } from '../../shared/json.js'\nimport { RuntimeError } from '../contracts.js'\nexport const legacy = (message: unknown, input?: Readable): boolean => input !== undefined && isRecord(message) && message.method === 'ping' && !(message instanceof RuntimeError)\n" },
  // ⓟ LIFE-861 fix2 B3 — 면제는 index.ts 최상위 MCP_LEGACY_METHODS 배열 요소 하나뿐: 같은 파일 다른 식·다른 파일·r2 리뷰어의 계산된 접근 꼴은 모두 위반
  { id: 'p-mcp2-declaration-exempt', expectComment: [], group: 'ⓟ', expect: null, mode: 'append', file: 'src/runtime/mcp/index.ts', source: "\nexport const probeExtra = 1\n" },
  { id: 'p-mcp3-herdr-name-in-declaration', group: 'ⓟ', expect: 'R4-wire-leak', mode: 'append', file: 'src/runtime/mcp/index.ts', patch: { file: 'src/runtime/mcp/index.ts', find: "export const MCP_LEGACY_METHODS: readonly string[] = ['ping']", replace: "export const MCP_LEGACY_METHODS: readonly string[] = ['ping', 'workspace.rename']" }, source: '\n' },
  { id: 'p-mcp3-herdr-template-in-declaration', group: 'ⓟ', expect: 'R4-wire-leak', mode: 'append', file: 'src/runtime/mcp/index.ts', patch: { file: 'src/runtime/mcp/index.ts', find: "export const MCP_LEGACY_METHODS: readonly string[] = ['ping']", replace: "export const MCP_LEGACY_METHODS: readonly string[] = ['ping', `tab.rename`]" }, source: '\n' },
  { id: 'p-mcp2-index-other-expression', group: 'ⓟ', expect: 'R4-wire-leak', mode: 'append', file: 'src/runtime/mcp/index.ts', source: "\nexport const probeFrame = { id: 'r1', method: 'ping' }\n" },
  { id: 'p-mcp2-index-other-const', group: 'ⓟ', expect: 'R4-wire-leak', mode: 'append', file: 'src/runtime/mcp/index.ts', source: "\nexport const OTHER_METHODS: readonly string[] = ['ping']\n" },
  { id: 'p-mcp2-index-nested-declaration', group: 'ⓟ', expect: 'R4-wire-leak', mode: 'append', file: 'src/runtime/mcp/index.ts', source: "\nexport function probeNested(): readonly string[] { const MCP_LEGACY_METHODS = ['ping']; return MCP_LEGACY_METHODS }\n" },
  { id: 'p-mcp2-sibling-declaration', group: 'ⓟ', expect: 'R4-wire-leak', file: 'src/runtime/mcp/boundary-probe-p2-sibling-declaration.ts', source: "export const MCP_LEGACY_METHODS: readonly string[] = ['ping']\n" },
  { id: 'p-mcp2-globalthis-eval', group: 'ⓟ', expect: 'R4-wire-leak', file: 'src/runtime/mcp/boundary-probe-p2-globalthis-eval.ts', source: "export const go = (sock: string) => { const net = globalThis['eval']('process.getBuiltinModule')('node:net'); net.connect(sock).write(JSON.stringify({ id: 'r1', method: 'ping' })) }\n" },
  { id: 'p-mcp2-paren-eval', group: 'ⓟ', expect: 'R4-wire-leak', file: 'src/runtime/mcp/boundary-probe-p2-paren-eval.ts', source: "export const go = (sock: string) => { const net = (0, eval)('process').getBuiltinModule('node:net'); net.connect(sock).write(JSON.stringify({ id: 'r1', method: 'ping' })) }\n" },
  { id: 'p-mcp2-function-call', group: 'ⓟ', expect: 'R4-wire-leak', file: 'src/runtime/mcp/boundary-probe-p2-function-call.ts', source: "export const go = (sock: string) => { const net = Function.call(null, 'return process.getBuiltinModule(\"node:net\")')(); net.connect(sock).write(JSON.stringify({ id: 'r1', method: 'ping' })) }\n" },
  { id: 'p-mcp2-constructor-constructor', group: 'ⓟ', expect: 'R4-wire-leak', file: 'src/runtime/mcp/boundary-probe-p2-constructor-constructor.ts', source: "export const go = (sock: string) => { const net = [].constructor.constructor('return process.getBuiltinModule(\"node:net\")')(); net.connect(sock).write(JSON.stringify({ id: 'r1', method: 'ping' })) }\n" },
  { id: 'p-mcp2-process-binding-index', group: 'ⓟ', expect: 'R4-wire-leak', file: 'src/runtime/mcp/boundary-probe-p2-process-binding-index.ts', source: "export const go = () => { const wrap = process['binding']('pipe_wrap'); return [wrap, 'ping'] }\n" },
  { id: 'p-mcp2-process-dlopen-index', group: 'ⓟ', expect: 'R4-wire-leak', file: 'src/runtime/mcp/boundary-probe-p2-process-dlopen-index.ts', source: "export const go = (file: string) => { const module = { exports: {} }; process['dlopen'](module, file); return [module, 'ping'] }\n" },
  { id: 'p-mcp2-builtin-name-join', group: 'ⓟ', expect: 'R4-wire-leak', file: 'src/runtime/mcp/boundary-probe-p2-builtin-name-join.ts', source: "export const go = (sock: string) => { const load = Reflect.get(process, 'getBuiltin' + 'Module'); const net = load('node:net'); net.connect(sock).write(JSON.stringify({ id: 'r1', method: 'ping' })) }\n" },
  { id: 'p-mcp-exported-vocabulary-flow', group: 'ⓟ', expect: 'R4-wire-leak', knownMiss: 'MCP 면제는 선언 자리의 리터럴만 본다 — 그 상수 값을 다른 파일이 리터럴 없이 받아 herdr 로 보내는 값 흐름 미추적', file: `${M}p-vocabulary-flow.ts`, source: "import net from 'node:net'\nimport { MCP_LEGACY_METHODS } from '../runtime/mcp/index.js'\nexport function go(sock: string) { net.connect(sock).write(JSON.stringify({ id: 'r1', method: MCP_LEGACY_METHODS[0] }) + '\\n') }\n" },
  { id: 'm-mobile-indirect-msg-type', group: 'ⓜ', expect: 'R4-wire-leak', knownMiss: '모바일 면제는 구문 위치만 본다 — 문장 간 값 흐름 미추적', file: 'src/main/mobile/boundary-probe-m-indirect-type.ts', source: "import net from 'node:net'\nexport function go(sock: string) { const msg = {type: 'ping'}; net.connect(sock).write(JSON.stringify({id: 'r3', method: msg.type}) + '\\n') }\n" },
  { id: 'm-mobile-indirect-client-types', group: 'ⓜ', expect: 'R4-wire-leak', knownMiss: '모바일 면제는 구문 위치만 본다 — CLIENT_TYPES 는 변수 이름으로 허용, 원소의 이후 쓰임 미추적', file: 'src/main/mobile/boundary-probe-m-indirect-client-types.ts', source: "const CLIENT_TYPES = ['hello', 'pair', 'ping'] as const\nexport const request = {id: 'r3', method: CLIENT_TYPES[2]}\n" },
]

/** 검사기 원문을 받아 `<tmp>/scripts/check-boundary.mjs` + `<tmp>/src`(전체 복사) + `<tmp>/node_modules`(링크 — 검사기가 typescript 를 쓴다) 를 만든다. */
function makeSandbox(checkerSource) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'l518-probe-'))
  fs.mkdirSync(path.join(root, 'scripts'))
  fs.writeFileSync(path.join(root, 'scripts/check-boundary.mjs'), checkerSource)
  fs.cpSync(path.join(APP_DIR, 'src'), path.join(root, 'src'), { recursive: true })
  fs.symlinkSync(path.join(APP_DIR, 'node_modules'), path.join(root, 'node_modules'), 'dir')
  return root
}

/** 칸이 기대대로인가 — nodetest·행렬·변이가 같은 판정식을 쓴다. */
/** 칸 상태 — `pass` · `fail` · `known-miss`(알려진 미검출, R4-A3). 검사기 실행 오류는 언제나 `fail`. */
export function cellState({ probe, cell }) {
  if (cell.completed === false) return 'fail'
  if (probe.knownMiss !== undefined) return cell.caught ? 'fail' : 'known-miss'
  const rules = probe.expect === null ? !cell.caught && cell.exit === 0 : cell.caught && cell.exit === 1
  const comments = probe.expectComment === undefined || JSON.stringify([...cell.commentTokens].sort()) === JSON.stringify([...probe.expectComment].sort())
  return rules && comments ? 'pass' : 'fail'
}

/** 기대대로 통과했나 — 알려진 미검출은 통과가 아니다(R4-A3). */
export function cellOk({ probe, cell }) {
  return cellState({ probe, cell }) === 'pass'
}

function runChecker(root) {
  const outFile = path.join(root, 'out.json')
  fs.rmSync(outFile, { force: true })
  let exit = 0
  try {
    execFileSync(process.execPath, [path.join(root, 'scripts/check-boundary.mjs'), outFile], { cwd: root, encoding: 'utf8', stdio: 'pipe' })
  } catch (error) {
    exit = error.status ?? -1
  }
  const report = fs.existsSync(outFile) ? JSON.parse(fs.readFileSync(outFile, 'utf8')) : null
  return { exit, report }
}

/**
 * 검사기 하나로 대조 묶음 전체를 돌린다. 반환: { clean, cells: [{ id, exit, rules, tokens, caught }] }.
 * caught = 그 대조 파일이 기대 규칙으로 실렸다(음성 대조는 그 파일의 위반이 하나라도 있으면 true).
 */
export function runProbes({ checkerSource, probes = PROBES }) {
  const root = makeSandbox(checkerSource)
  try {
    const clean = runChecker(root)
    const cells = probes.map((probe) => {
      const target = path.join(root, probe.file)
      const original = probe.mode === 'append' ? fs.readFileSync(target, 'utf8') : null
      const patchTarget = probe.patch ? path.join(root, probe.patch.file) : null
      const patchOriginal = patchTarget ? fs.readFileSync(patchTarget, 'utf8') : null
      try {
        if (patchTarget) {
          if (!patchOriginal.includes(probe.patch.find)) throw new Error(`${probe.id}: 덧댈 자리 없음 — ${probe.patch.find}`)
          fs.writeFileSync(patchTarget, patchOriginal.replace(probe.patch.find, probe.patch.replace))
        }
        // append 의 바탕은 덧댄 **뒤**의 대상이다 — 같은 파일을 patch 하고 append 하면 patch 가 사라지던 결함(r3 낮음 1 참고). 원복은 덧대기 전 `original`.
        fs.writeFileSync(target, (probe.mode === 'append' ? fs.readFileSync(target, 'utf8') : '') + probe.source)
        const { exit, report } = runChecker(root)
        const mine = (report?.위반 ?? []).filter((item) => item.file === probe.file)
        // IPC 칸 키는 기준판 `shared/types 만인가` → 지금판 `src/shared 만인가` (Q1 정정).
        const surface = report?.['IPC 표면'] ?? {}
        const ipcOk = surface['src/shared 만인가'] ?? surface['shared/types 만인가']
        const rules = [...new Set(mine.map((item) => item.rule)), ...(ipcOk === false ? ['IPC'] : [])]
        return {
          id: probe.id,
          exit,
          rules,
          tokens: mine.flatMap((item) => item.tokens ?? [item.specifier]),
          commentTokens: (report?.주석언급?.항목 ?? []).filter((item) => item.file === probe.file).flatMap((item) => item.tokens),
          // 검사기가 정상 완료했나 — 보고서가 있고 exit 0·1. 실행 오류를 「안 잡음」 으로 읽지 않게(R4-A3).
          completed: report !== null && (exit === 0 || exit === 1),
          caught: probe.expect === null ? mine.length > 0 : rules.includes(probe.expect),
        }
      } finally {
        if (original === null) fs.rmSync(target, { force: true })
        else fs.writeFileSync(target, original)
        if (patchTarget) fs.writeFileSync(patchTarget, patchOriginal)
      }
    })
    const surface = clean.report?.['IPC 표면'] ?? {}
    return {
      clean: { exit: clean.exit, 위반: clean.report?.위반.length ?? null, 파일수: clean.report?.범위.파일수 ?? null, ipc: surface['src/shared 만인가'] ?? surface['shared/types 만인가'] ?? null },
      cells,
    }
  } finally {
    fs.rmSync(root, { recursive: true, force: true })
  }
}
