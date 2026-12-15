export function Splash({ label }: { label?: string }) {
  return (
    <div className="fixed inset-0 flex flex-col items-center justify-center gap-4 bg-brand text-white">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src="/logo.png" alt="Breadfast" className="h-24 w-24 animate-pulse rounded-3xl" />
      {label ? <p className="text-lg font-semibold">{label}</p> : null}
    </div>
  );
}
