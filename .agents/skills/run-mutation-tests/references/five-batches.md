# Five parallel cargo-fallow batches

Use Bash and jq from the frozen repository root after completing the [runner prerequisites](../../../../8_tooling/e2e/mutation/README.md#coverage-selected-batches-with-cargo-fallow). Run the blocks in the same shell. All paths, IDs and counts come from the current inventory.

## Plan and check the five file sets

```bash
set -euo pipefail
mkdir -p .local
campaign=$(mktemp -d .local/mutation-XXXXXXXX)
seed=aimap-fallow-v1
git rev-parse HEAD > "$campaign/revision"
fallow() { python3 8_tooling/e2e/mutation/fallow.py "$@" --seed "$seed"; }
fallow inventory --out "$campaign/inventory"

# Spread the largest files across the batches first.
jq -r '.mutants | group_by(.file) | sort_by(-length) | .[][0].file' \
  "$campaign/inventory/result.json" |
  awk -v dir="$campaign" '{ print > (dir "/files-" ((NR-1)%5+1)) }'

batch() {
  local mode=$1 number=$2 file
  local -a args=()
  while IFS= read -r file; do args+=(--file "$file"); done < "$campaign/files-$number"
  fallow "$mode" "${args[@]}" --out "$campaign/$mode-$number"
}

for n in 1 2 3 4 5; do batch inventory "$n"; done
jq -es '
  def identities: .mutants[] | [.id,.file,.line,.column,.tier,.operator,.original,.replacement];
  ([.[0] | identities] | sort) as $all |
  ([.[1:][] | identities] | sort) as $parts |
  length == 6 and $parts == $all and ($all | map(.[0]) | unique | length) == ($all | length)
' "$campaign/inventory/result.json" "$campaign"/inventory-[1-5]/result.json
```

## Warm the reference and launch

```bash
first_id=$(jq -er '.mutants[0].id' "$campaign/inventory/result.json")
fallow inspect --id "$first_id" --out "$campaign/reference"

pids=()
for n in 1 2 3 4 5; do
  batch run "$n" > "$campaign/run-$n.log" 2>&1 &
  pids+=("$!")
done
failed=0
for pid in "${pids[@]}"; do wait "$pid" || failed=1; done
test "$failed" -eq 0
```

Inspect builds or loads the full registry's coverage map. Keep the same dependency paths, fixture bytes and seed for the five runs. Use a separate shell to read journals while the workers run. Each invocation owns its native work directory, case traces and verdicts. Keep native jobs and browser workers at one per invocation. The adapter relies on ordered serial collection, and native retry classification can change with the job count. Each new partition pays for its own reference runs, even with a warm map.

## Reconcile

```bash
for n in 1 2 3 4 5; do
  jq -es '
    (.[0].mutants | map(.id) | sort) == (.[1].mutants | map(.id) | sort)
    and all(.[1].mutants[]; .status != "pending")
  ' "$campaign/inventory-$n/result.json" "$campaign/run-$n/result.json"
done
jq -s '[.[].mutants[]] | group_by(.status) | map({status: .[0].status, count: length})' \
  "$campaign"/run-[1-5]/result.json
```

Use the selected browser keys and the actual chain trace to interpret an outcome. `--id` identifies a native candidate for **inspect**. Narrowing a run with `--file` and `--max-mutants 1` does not guarantee that candidate will execute. For a full ordinary verification with coverage selection disabled, the native run option is `--no-selection`.
