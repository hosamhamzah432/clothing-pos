export interface Toast {
  id: number;
  message: string;
  kind: 'info' | 'success' | 'error';
}

export function Toasts({ toasts }: { toasts: Toast[] }) {
  return (
    <div className="toasts" role="status" aria-live="polite">
      {toasts.map((x) => (
        <div key={x.id} className={`toast toast-${x.kind}`}>
          {x.message}
        </div>
      ))}
    </div>
  );
}
