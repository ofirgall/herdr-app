/** Resume chat (stub: a later task builds it). `openResumeSheet(ids)` is the entry point screens call. */
import { Sheet } from "../components";
import { closeSheet, openSheet } from "../sheets";

export interface ResumeIds { machine: string; id: string; }

export function ResumeSheet({ ids }: { ids: ResumeIds }) {
  void ids;
  return (
    <Sheet label="Resume chat" onClose={closeSheet}>
      <h2>Resume chat</h2>
      <p>Not available yet.</p>
    </Sheet>
  );
}

export function openResumeSheet(ids: ResumeIds): void {
  openSheet(<ResumeSheet ids={ids} />);
}
