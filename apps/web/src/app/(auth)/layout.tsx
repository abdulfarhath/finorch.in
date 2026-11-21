/** Signed-out pages (login, sign-up, forgot and reset password): one centred card, no app shell. */
export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <main id="main" tabIndex={-1} className="flex flex-1 items-start justify-center overflow-y-auto px-4 pt-[12vh]">
      <div className="w-full max-w-sm rounded-xl border bg-surface p-6">{children}</div>
    </main>
  );
}
