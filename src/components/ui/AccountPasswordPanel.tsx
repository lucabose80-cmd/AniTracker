"use client";

import { useState } from "react";
import {
  EmailAuthProvider,
  GoogleAuthProvider,
  User,
  linkWithCredential,
  reauthenticateWithCredential,
  reauthenticateWithPopup,
  sendPasswordResetEmail,
  updatePassword,
} from "firebase/auth";
import {
  ChevronDown,
  ChevronUp,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  Mail,
} from "lucide-react";
import { auth } from "@/lib/firebase";
import { toast } from "@/lib/ui-feedback";
import { isNativeApp } from "@/lib/platform";
import { getNativeGoogleIdToken } from "@/lib/nativeBridge";

interface AccountPasswordPanelProps {
  user: User;
  allowGoogleReauth?: boolean;
}

function mapPasswordError(err: unknown): string {
  const code =
    typeof err === "object" && err !== null && "code" in err
      ? String((err as { code?: unknown }).code)
      : "";

  switch (code) {
    case "auth/weak-password":
      return "Das Passwort muss mindestens 6 Zeichen lang sein.";
    case "auth/wrong-password":
    case "auth/invalid-credential":
      return "Das aktuelle Passwort ist leider nicht korrekt.";
    case "auth/requires-recent-login":
      return "Bitte bestätige kurz deine Anmeldung (aktuelles Passwort oder erneuter Login).";
    case "auth/too-many-requests":
      return "Zu viele Versuche. Bitte warte einen Moment.";
    case "auth/network-request-failed":
      return "Keine Netzwerkverbindung. Bitte prüfe dein Internet.";
    case "auth/popup-closed-by-user":
    case "auth/cancelled-popup-request":
      return "Bestätigung wurde abgebrochen.";
    default:
      if (!code && err instanceof Error && err.message) {
        return err.message;
      }
      return "Aktion fehlgeschlagen. Bitte versuche es erneut.";
  }
}

export function AccountPasswordPanel({
  user,
  allowGoogleReauth = true,
}: AccountPasswordPanelProps) {
  const [isOpen, setIsOpen] = useState(false);
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [showCurrentPassword, setShowCurrentPassword] = useState(false);
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [needsCurrentPassword, setNeedsCurrentPassword] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isSendingReset, setIsSendingReset] = useState(false);
  const [statusMessage, setStatusMessage] = useState<{
    type: "success" | "error";
    text: string;
  } | null>(null);
  const [, setProviderRefresh] = useState(0);

  const hasPasswordProvider = user.providerData.some(
    (p) => p.providerId === "password"
  );
  const hasGoogleProvider = user.providerData.some(
    (p) => p.providerId === "google.com"
  );

  const handleSavePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting) return;
    setStatusMessage(null);

    if (!user.email) {
      setStatusMessage({
        type: "error",
        text: "Für diesen Account ist keine E-Mail-Adresse hinterlegt.",
      });
      return;
    }

    if (newPassword.length < 6) {
      setStatusMessage({
        type: "error",
        text: "Das neue Passwort muss mindestens 6 Zeichen lang sein.",
      });
      return;
    }

    setIsSubmitting(true);
    try {
      if (!hasPasswordProvider) {
        const cred = EmailAuthProvider.credential(user.email, newPassword);
        try {
          await linkWithCredential(user, cred);
        } catch (linkErr) {
          const code =
            typeof linkErr === "object" && linkErr !== null && "code" in linkErr
              ? String((linkErr as { code?: unknown }).code)
              : "";
          if (
            code === "auth/requires-recent-login" &&
            hasGoogleProvider &&
            allowGoogleReauth
          ) {
            if (isNativeApp()) {
              const idToken = await getNativeGoogleIdToken();
              await reauthenticateWithCredential(
                user,
                GoogleAuthProvider.credential(idToken)
              );
            } else {
              await reauthenticateWithPopup(user, new GoogleAuthProvider());
            }
            await linkWithCredential(user, cred);
          } else {
            throw linkErr;
          }
        }
      } else {
        if (currentPassword) {
          const currentCred = EmailAuthProvider.credential(
            user.email,
            currentPassword
          );
          await reauthenticateWithCredential(user, currentCred);
        }
        try {
          await updatePassword(user, newPassword);
        } catch (updErr) {
          const code =
            typeof updErr === "object" && updErr !== null && "code" in updErr
              ? String((updErr as { code?: unknown }).code)
              : "";
          if (code === "auth/requires-recent-login") {
            if (!currentPassword) {
              setNeedsCurrentPassword(true);
              setStatusMessage({
                type: "error",
                text: "Bitte gib zur Bestätigung dein aktuelles Passwort ein (oder nutze den Reset-Link unten).",
              });
              return;
            }
          }
          throw updErr;
        }
      }

      await user.reload().catch(() => {});
      setProviderRefresh((c) => c + 1);
      setCurrentPassword("");
      setNewPassword("");
      setNeedsCurrentPassword(false);
      setShowCurrentPassword(false);
      setShowNewPassword(false);

      const successText = hasPasswordProvider
        ? "Passwort erfolgreich aktualisiert."
        : "Passwort festgelegt! Du kannst dich jetzt auch mit E-Mail & Passwort anmelden.";
      setStatusMessage({ type: "success", text: successText });
      toast.success(successText);
    } catch (err) {
      const msg = mapPasswordError(err);
      setStatusMessage({ type: "error", text: msg });
      toast.error(msg);
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleSendResetEmail = async () => {
    if (isSendingReset || !user.email || !auth) return;
    setStatusMessage(null);
    setIsSendingReset(true);
    try {
      await sendPasswordResetEmail(auth, user.email);
      const text = `Reset-Link wurde an ${user.email} gesendet (prüfe ggf. auch den Spam-Ordner).`;
      setStatusMessage({ type: "success", text });
      toast.success("Passwort-Reset-E-Mail gesendet!");
    } catch (err) {
      const msg = mapPasswordError(err);
      setStatusMessage({ type: "error", text: msg });
      toast.error(msg);
    } finally {
      setIsSendingReset(false);
    }
  };

  return (
    <div className="w-full mt-2">
      <button
        type="button"
        onClick={() => setIsOpen((prev) => !prev)}
        className="w-full flex items-center justify-between gap-2 rounded-xl border border-gray-800 bg-surface-inset hover:border-gray-700 px-3.5 py-2.5 text-left transition"
      >
        <span className="flex items-center gap-2 text-xs font-bold text-gray-200">
          <KeyRound size={15} className="text-accent-text shrink-0" />
          Passwort &amp; Login-Daten
        </span>
        {isOpen ? (
          <ChevronUp size={15} className="text-gray-400 shrink-0" />
        ) : (
          <ChevronDown size={15} className="text-gray-400 shrink-0" />
        )}
      </button>

      {isOpen && (
        <div className="mt-2 rounded-xl border border-gray-800 bg-surface-inset p-3.5 flex flex-col gap-3 text-left animate-fade-in">
          <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
            <span className="text-gray-400 mr-1">Aktive Logins:</span>
            {hasPasswordProvider && (
              <span className="px-2 py-0.5 rounded-full bg-accent-soft border border-accent-border text-accent-light font-semibold">
                E-Mail &amp; Passwort
              </span>
            )}
            {hasGoogleProvider && (
              <span className="px-2 py-0.5 rounded-full bg-blue-500/15 border border-blue-500/30 text-blue-300 font-semibold">
                Google
              </span>
            )}
          </div>

          <p className="text-[11px] text-gray-400 leading-relaxed">
            Aus Sicherheitsgründen speichert Firebase bestehende Passwörter
            einweg-verschlüsselt und kann sie nicht im Klartext anzeigen. Hier
            kannst du direkt ein neues Passwort{" "}
            {hasPasswordProvider ? "setzen bzw. ändern" : "für E-Mail-Login festlegen"}{" "}
            oder dir einen Reset-Link senden.
          </p>

          {statusMessage && (
            <div
              className={`rounded-lg border px-3 py-2 text-xs leading-snug ${
                statusMessage.type === "success"
                  ? "border-emerald-500/35 bg-emerald-500/10 text-emerald-200"
                  : "border-rose-500/35 bg-rose-500/10 text-rose-200"
              }`}
            >
              {statusMessage.text}
            </div>
          )}

          <form onSubmit={handleSavePassword} className="flex flex-col gap-2.5">
            {hasPasswordProvider && needsCurrentPassword && (
              <div>
                <label className="mb-1 block text-[11px] font-semibold text-gray-300">
                  Aktuelles Passwort
                </label>
                <div className="relative">
                  <input
                    type={showCurrentPassword ? "text" : "password"}
                    value={currentPassword}
                    onChange={(e) => setCurrentPassword(e.target.value)}
                    autoComplete="current-password"
                    disabled={isSubmitting}
                    required
                    placeholder="Aktuelles Passwort"
                    className="w-full rounded-lg border border-gray-700 bg-surface-control px-3 py-2 pr-10 text-xs text-white focus:border-accent-border-strong focus:outline-none disabled:opacity-50"
                  />
                  <button
                    type="button"
                    onClick={() => setShowCurrentPassword((prev) => !prev)}
                    aria-label={
                      showCurrentPassword
                        ? "Aktuelles Passwort verbergen"
                        : "Aktuelles Passwort anzeigen"
                    }
                    className="absolute inset-y-0 right-0 flex items-center px-2.5 text-gray-400 hover:text-white"
                  >
                    {showCurrentPassword ? (
                      <EyeOff size={15} />
                    ) : (
                      <Eye size={15} />
                    )}
                  </button>
                </div>
              </div>
            )}

            <div>
              <label className="mb-1 block text-[11px] font-semibold text-gray-300">
                {hasPasswordProvider
                  ? "Neues Passwort"
                  : "Passwort für E-Mail-Login festlegen"}
              </label>
              <div className="relative">
                <input
                  type={showNewPassword ? "text" : "password"}
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  autoComplete="new-password"
                  minLength={6}
                  required
                  disabled={isSubmitting}
                  placeholder="Mindestens 6 Zeichen"
                  className="w-full rounded-lg border border-gray-700 bg-surface-control px-3 py-2 pr-10 text-xs text-white focus:border-accent-border-strong focus:outline-none disabled:opacity-50"
                />
                <button
                  type="button"
                  onClick={() => setShowNewPassword((prev) => !prev)}
                  aria-label={
                    showNewPassword ? "Passwort verbergen" : "Passwort anzeigen"
                  }
                  className="absolute inset-y-0 right-0 flex items-center px-2.5 text-gray-400 hover:text-white"
                >
                  {showNewPassword ? <EyeOff size={15} /> : <Eye size={15} />}
                </button>
              </div>
            </div>

            <div className="flex flex-col sm:flex-row gap-2 pt-1">
              <button
                type="submit"
                disabled={isSubmitting}
                className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-lg bg-accent hover:bg-accent-hover px-3 py-2 text-xs font-bold text-white transition disabled:opacity-50"
              >
                {isSubmitting && <Loader2 size={14} className="animate-spin" />}
                {hasPasswordProvider ? "Passwort ändern" : "Passwort festlegen"}
              </button>

              {user.email && (
                <button
                  type="button"
                  onClick={handleSendResetEmail}
                  disabled={isSendingReset || isSubmitting}
                  className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-gray-700 bg-surface-control hover:bg-gray-800 px-3 py-2 text-xs font-semibold text-gray-200 transition disabled:opacity-50"
                >
                  {isSendingReset ? (
                    <Loader2 size={14} className="animate-spin" />
                  ) : (
                    <Mail size={14} />
                  )}
                  Reset-E-Mail senden
                </button>
              )}
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
