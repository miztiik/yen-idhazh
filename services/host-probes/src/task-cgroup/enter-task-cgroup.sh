#!/bin/bash
# Move only this launcher, then replace it with the unchanged workload.

enter_task_cgroup() {
  local token="${IDHAZH_TASK_CGROUP:-}" entry parent directory stamp mode name
  local token_pattern='^(direct|hosted):(idhazh-task-[a-f0-9]{32}):([0-9]{1,20}):([0-9]{1,20})$'
  local parent_pattern='^/([A-Za-z0-9_.@:+-]+(/[A-Za-z0-9_.@:+-]+)*)?$'
  [[ "$token" =~ $token_pattern ]] || return 1
  mode="${BASH_REMATCH[1]}"
  name="${BASH_REMATCH[2]}"
  stamp="${BASH_REMATCH[3]}:${BASH_REMATCH[4]}"
  IFS= read -r entry < /proc/self/cgroup || return 1
  [[ "$entry" == 0::* ]] || return 1
  parent="${entry#0::}"
  [[ "$parent" =~ $parent_pattern && "/${parent#/}/" != *'/../'* && "/${parent#/}/" != *'/./'* ]] || return 1
  directory="/sys/fs/cgroup${parent%/}/$name"
  [[ "$(/usr/bin/stat -f -c %T -- "$directory")" == cgroup2fs &&
    "$(/usr/bin/stat -c '%d:%i' -- "$directory")" == "$stamp" ]] || return 1

  if ! { printf '0\n' > "$directory/cgroup.procs"; } 2>/dev/null; then
    [[ "$mode" == hosted && "${GITHUB_ACTIONS:-}" == true && "${RUNNER_ENVIRONMENT:-}" == github-hosted ]] || return 1
    # The only privileged write moves this waiting shell, never runs its command.
    printf '%s\n' "$$" | /usr/bin/sudo -n -- /usr/bin/tee -- "$directory/cgroup.procs" >/dev/null 2>&1 || return 1
  fi
  IFS= read -r entry < /proc/self/cgroup && [[ "$entry" == "0::${parent%/}/$name" ]]
}

if ! enter_task_cgroup 2>/dev/null; then
  printf '%s\n' '::warning title=Task cgroup::workload admission could not be verified' >&2
fi
exec -- "$@"
