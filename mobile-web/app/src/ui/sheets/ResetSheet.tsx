import { describeOp } from "../../layout-overrides/describe";
import { namesOf } from "../../layout-overrides/names";
import { Sheet } from "../components";
import { useSubscription } from "../hooks";
import { useServices } from "../services";
import { closeSheet, openSheet } from "../sheets";

/**
 * "Reset to PC layout?": every change the phone has, in words, each with its own Undo; Reset all drops
 * them all (this sheet is the confirmation). Changes of every machine are listed, under its name when
 * there are several.
 */
export function ResetSheet() {
  const { machines, store } = useServices();
  const layout = store.layout;
  useSubscription(layout);
  useSubscription(machines);
  const sessions = machines.list();
  const several = sessions.length > 1;
  const groups = sessions.flatMap((s) =>
    layout.scopes().filter((sc) => sc === s.config.id || sc.startsWith(`${s.config.id}>`)).map((scope) => ({ s, scope, ops: layout.ops(scope) })),
  ).filter((g) => g.ops.length);
  const total = layout.total();
  return (
    <Sheet label="Reset" onClose={closeSheet}>
      <h2>Reset to PC layout?</h2>
      {!total ? (
        <p>Nothing is changed on this phone.</p>
      ) : (
        <>
          <p>This undoes {total === 1 ? "this change" : `these ${total} changes`}. Your computer's sidebar does not change.</p>
          {groups.map(({ s, scope, ops }) => {
            const names = namesOf(s.state.layout, s.state.meta[""], ops);
            const machine = scope.includes(">") ? scope.slice(scope.indexOf(">") + 1) : s.config.name;
            return (
              <div key={scope} class="reset-group">
                {several ? <div class="group-head"><span>{machine}</span></div> : null}
                <ul class="reset-list">
                  {ops.map((op, i) => (
                    <li key={`${scope}:${i}`} class="reset-item">
                      <span class="reset-text">{describeOp(op, names)}</span>
                      <button class="btn small" aria-label={`Undo ${describeOp(op, names)}`} onClick={() => layout.remove(scope, i)}>Undo</button>
                    </li>
                  ))}
                </ul>
              </div>
            );
          })}
        </>
      )}
      <div class="actions">
        <button class="btn" onClick={closeSheet}>{total ? "Cancel" : "Close"}</button>
        {total ? <button class="btn danger" onClick={() => { layout.resetAll(); closeSheet(); }}>Reset all</button> : null}
      </div>
    </Sheet>
  );
}

export function openResetSheet(): void {
  openSheet(<ResetSheet />);
}
