import { AUTH_TERMS, SHELL_TERMS } from "@orchesh/shared";
import { Avatar, type AvatarWho } from "@/components/Avatar";
import { BrandMark } from "@/components/shell/icons";
import "@/components/shell/shell.css";

const SCENE: AvatarWho[] = ["gst", "shopping", "reports", "hr"];

/** Signed-out pages (login, sign-up, forgot and reset password): SignIn.html, form left, commander and officers right. */
export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="shell-scroll">
      <div className="hm auth auth-shell">
        <main id="main" tabIndex={-1} className="auth-form">
          <div className="brand">
            <BrandMark />
            {SHELL_TERMS.brand}
          </div>
          {children}
        </main>
        <div className="auth-scene">
          <div className="stack">
            <Avatar role="commander" size={180} label={AUTH_TERMS.commander} className="big" />
            <div className="row">
              {SCENE.map((w) => <Avatar key={w} role="officer" who={w} state="idle" size={96} decorative />)}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
