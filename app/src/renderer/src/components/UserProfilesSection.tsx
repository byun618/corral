// 설정 › 프로필 (CORR-57 C3③) — 프로필 목록(활성 표시)·이름 바꾸기(만들기와 같은 검증)·삭제(확인에 옮길 레포 수, 취소면 변화 0).
// 마지막 프로필은 삭제 단추가 꺼지고 이유가 보인다(E9). 만들기·전환은 사이드바 프로필 팝오버가 맡는다.
import { useState } from 'react'
import { LAST_PROFILE_REASON, type ProfileChange, type UserProfile } from '../../../shared/user-profiles.js'
import { SettingsSubsectionHeader } from './SettingsControls.js'

export type UserProfilesSectionProps = {
  profiles: readonly UserProfile[]
  activeId: string
  /** 그 프로필에 귀속된 등록 레포 수 — 삭제 확인 문구. */
  repoCountOf: (id: string) => number
  /** 그 프로필에 지정된 스페이스 수 — 삭제 확인에 한 줄 더 보인다(CORR-59 R6, 0 이면 줄 없음). 없으면 줄 없음. */
  spaceCountOf?: (id: string) => number
  /** 그 프로필에 지정된 개인 에이전트 수 — 삭제 확인에 한 줄 더(CORR-60 D8, 0 이면 줄 없음). 없으면 줄 없음. */
  agentCountOf?: (id: string) => number
  onRename: (input: { id: string; name: string }) => ProfileChange
  onDelete: (id: string) => ProfileChange
}

type Editing = { id: string; name: string; error: string | null }

export function UserProfilesSection({ profiles, activeId, repoCountOf, spaceCountOf, agentCountOf, onRename, onDelete }: UserProfilesSectionProps): React.JSX.Element {
  const [editing, setEditing] = useState<Editing | null>(null)
  const [confirming, setConfirming] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const last = profiles.length <= 1

  const commitRename = (): void => {
    if (editing === null) return
    const result = onRename({ id: editing.id, name: editing.name })
    switch (result.kind) {
      case 'ok':
        setEditing(null)
        return
      case 'rejected':
        setEditing({ ...editing, error: result.reason })
        return
    }
  }

  /** 삭제 뒤 레포가 갈 프로필 — 지운 것이 활성이면 남은 첫 프로필, 아니면 활성(E9). */
  const destinationOf = (id: string): UserProfile | null => {
    const rest = profiles.filter((profile) => profile.id !== id)
    return id === activeId ? (rest[0] ?? null) : (profiles.find((profile) => profile.id === activeId) ?? null)
  }

  return (
    <section className="settings-appearance-block" data-settings-block="user-profiles">
      <SettingsSubsectionHeader title="프로필" description="프로필마다 사이드바에 보일 레포를 나눕니다. 전환은 보기만 바꾸고 세션·터미널은 뒤에서 계속 돕니다." />
      {error === null ? null : (
        <p className="settings-row-description" role="alert" data-user-profile-section-error="">
          {error}
        </p>
      )}
      <div className="settings-indent settings-rows" data-user-profile-rows="">
        {profiles.map((profile) => {
          const isEditing = editing?.id === profile.id
          const destination = destinationOf(profile.id)
          const count = repoCountOf(profile.id)
          const spaceCount = spaceCountOf?.(profile.id) ?? 0
          const agentCount = agentCountOf?.(profile.id) ?? 0
          return (
            <div key={profile.id} className="settings-row" data-user-profile-row={profile.id} aria-current={profile.id === activeId ? 'true' : undefined}>
              <div className="settings-row-text">
                {isEditing ? (
                  <>
                    <input
                      className="user-profile-input"
                      data-user-profile-rename-input={profile.id}
                      aria-label="프로필 이름"
                      autoFocus
                      value={editing.name}
                      onChange={(event) => setEditing({ id: profile.id, name: event.target.value, error: null })}
                      onKeyDown={(event) => {
                        if (event.nativeEvent.isComposing) return
                        if (event.key === 'Enter') {
                          event.preventDefault()
                          commitRename()
                        } else if (event.key === 'Escape') {
                          event.preventDefault()
                          event.stopPropagation()
                          setEditing(null)
                        }
                      }}
                    />
                    {editing.error === null ? null : (
                      <p className="user-profile-error" role="alert" data-user-profile-rename-error={profile.id}>
                        {editing.error}
                      </p>
                    )}
                  </>
                ) : (
                  <span className="settings-row-label" data-user-profile-row-name="">
                    {profile.name}
                    {profile.id === activeId ? <span data-user-profile-row-active=""> · 사용 중</span> : null}
                  </span>
                )}
                {confirming === profile.id && destination !== null ? (
                  <p className="settings-row-description" data-user-profile-delete-confirm={profile.id}>
                    「{profile.name}」 을 지우면 레포 {count}개를 「{destination.name}」 로 옮깁니다.
                  </p>
                ) : null}
                {confirming === profile.id && destination !== null && spaceCount > 0 ? (
                  <p className="settings-row-description" data-user-profile-delete-spaces={profile.id}>
                    이 프로필에 지정한 스페이스 {spaceCount}개도 「{destination.name}」 로 옮깁니다.
                  </p>
                ) : null}
                {confirming === profile.id && destination !== null && agentCount > 0 ? (
                  <p className="settings-row-description" data-user-profile-delete-agents={profile.id}>
                    에이전트 {agentCount}개도 「{destination.name}」 로 옮깁니다.
                  </p>
                ) : null}
              </div>
              <div className="settings-row-control">
                {isEditing ? (
                  <>
                    <button type="button" className="shortcut-text-button" data-user-profile-rename-save={profile.id} onClick={commitRename}>
                      저장
                    </button>
                    <button type="button" className="shortcut-text-button" data-user-profile-rename-cancel={profile.id} onClick={() => setEditing(null)}>
                      취소
                    </button>
                  </>
                ) : confirming === profile.id ? (
                  <>
                    <button
                      type="button"
                      className="shortcut-text-button is-primary"
                      data-user-profile-delete-yes={profile.id}
                      onClick={() => {
                        setConfirming(null)
                        const result = onDelete(profile.id)
                        setError(result.kind === 'rejected' ? result.reason : null)
                      }}
                    >
                      삭제
                    </button>
                    <button type="button" className="shortcut-text-button" data-user-profile-delete-no={profile.id} onClick={() => setConfirming(null)}>
                      취소
                    </button>
                  </>
                ) : (
                  <>
                    <button type="button" className="shortcut-text-button" data-user-profile-rename={profile.id} onClick={() => { setConfirming(null); setEditing({ id: profile.id, name: profile.name, error: null }) }}>
                      이름 바꾸기
                    </button>
                    <button
                      type="button"
                      className="shortcut-text-button"
                      data-user-profile-delete={profile.id}
                      disabled={last}
                      title={last ? LAST_PROFILE_REASON : undefined}
                      onClick={() => { setEditing(null); setConfirming(profile.id) }}
                    >
                      삭제
                    </button>
                  </>
                )}
              </div>
            </div>
          )
        })}
      </div>
      {last ? (
        <p className="settings-row-description" data-user-profile-last-reason="">
          {LAST_PROFILE_REASON} — 프로필은 하나 이상 있어야 합니다.
        </p>
      ) : null}
    </section>
  )
}
