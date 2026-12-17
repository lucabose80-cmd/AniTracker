"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Home, Calendar, Library, Search, User } from "lucide-react";
import { useAppStore } from "@/lib/store";
import { useIsNativeApp } from "@/lib/platform";

const navItems = [
  { name: "Home", href: "/", icon: Home },
  { name: "Kalender", href: "/calendar", icon: Calendar },
  { name: "Bibliothek", href: "/library", icon: Library },
  { name: "Suche", href: "/search", icon: Search },
  { name: "Profil", href: "/profile", icon: User },
];

const NON_KEYBOARD_INPUT_TYPES = new Set([
  "checkbox",
  "radio",
  "button",
  "submit",
  "reset",
  "file",
  "range",
  "color",
  "image",
  "hidden",
]);

function isTextInputElement(el: EventTarget | null): boolean {
  if (!(el instanceof HTMLElement)) return false;
  if (el.isContentEditable) return true;
  if (el.tagName === "TEXTAREA" || el.tagName === "SELECT") return true;
  if (el.tagName === "INPUT") {
    const inputType = ((el as HTMLInputElement).type || "text").toLowerCase();
    return !NON_KEYBOARD_INPUT_TYPES.has(inputType);
  }
  return false;
}

export function BottomNav() {
  const pathname = usePathname();
  const nativeApp = useIsNativeApp();
  const [keyboardOpen, setKeyboardOpen] = useState(false);

  useEffect(() => {
    if (!nativeApp) return;

    let blurTimer: ReturnType<typeof setTimeout> | null = null;

    const handleFocusIn = (event: FocusEvent) => {
      if (isTextInputElement(event.target)) {
        if (blurTimer) {
          clearTimeout(blurTimer);
          blurTimer = null;
        }
        setKeyboardOpen(true);
      }
    };

    const handleFocusOut = () => {
      if (blurTimer) {
        clearTimeout(blurTimer);
      }
      blurTimer = setTimeout(() => {
        if (!isTextInputElement(document.activeElement)) {
          setKeyboardOpen(false);
        }
      }, 120);
    };

    document.addEventListener("focusin", handleFocusIn);
    document.addEventListener("focusout", handleFocusOut);

    return () => {
      if (blurTimer) {
        clearTimeout(blurTimer);
      }
      document.removeEventListener("focusin", handleFocusIn);
      document.removeEventListener("focusout", handleFocusOut);
    };
  }, [nativeApp]);

  if (nativeApp && keyboardOpen) {
    return null;
  }

  return (
    <nav className="fixed bottom-0 left-0 z-50 w-full border-t border-gray-800 bg-app/95 pb-safe pt-2 backdrop-blur-md px-2">
      <div className="mx-auto flex h-14 max-w-md items-center justify-between px-4">
        {navItems.map((item) => {
          const Icon = item.icon;
          const isActive =
            item.href === "/"
              ? pathname === "/"
              : pathname === item.href || pathname.startsWith(`${item.href}/`);

          return (
            <Link
              key={item.name}
              href={item.href}
              onClick={() => {
                // Only trigger a manual reload when tapping the already-active tab
                if (pathname === item.href) {
                  useAppStore.getState().triggerReload();
                }
              }}
              className={`flex flex-col items-center justify-center space-y-1 relative transition-colors ${
                isActive
                  ? "text-accent-text"
                  : "text-gray-400 hover:text-gray-200"
              }`}
            >
              <div className="relative">
                <Icon size={23} strokeWidth={isActive ? 2.5 : 2} />
              </div>
              <span className="text-[10px] font-medium">{item.name}</span>
            </Link>
          );
        })}
      </div>
    </nav>
  );
}
