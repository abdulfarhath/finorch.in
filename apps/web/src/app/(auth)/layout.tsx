import { AUTH_TERMS, TAGLINE } from "@orchesh/shared";
import { Avatar, type AvatarWho } from "@/components/Avatar";
import { BrandWordmark } from "@/components/shell/icons";
import "@/components/shell/shell.css";

const SCENE: AvatarWho[] = ["gst", "shopping", "reports", "hr"];

/** Signed-out pages (login, sign-up, forgot and reset password): SignIn.html, form left, commander and officers right. */
export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="shell-scroll">
      <div className="hm auth auth-shell">
        <main id="main" tabIndex={-1} className="auth-form">
          <div className="brand">
            <BrandWordmark height={36} tagline={TAGLINE} />
          </div>
          {children}
        </main>
        <div className="auth-scene">
          <div className="stack">
            <Avatar role="orchestrator" size={180} label={AUTH_TERMS.orchestrator} className="big" />
            <div className="row">
              {SCENE.map((w) => <Avatar key={w} role="agent" palette={w} size={96} decorative />)}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
