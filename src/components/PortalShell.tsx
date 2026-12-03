"use client";
import { DocumentStyleSetupNotice } from "./DocumentStyleSetupNotice";
import { confirmAction } from "./ConfirmationHost";
import { useOptionalParent } from "@/lib/parent-context";
import { AttendanceSetup } from "./StaffAttendanceWorkspace";
import { SubscriptionWarning } from "./SubscriptionOverview";
import { canManageSchoolBilling } from "@/lib/billing-access";
import ChangePassword from "./ChangePassword";
import BranchSwitcher from "./BranchSwitcher";
import { routeFeature } from "@/lib/plan-features";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  Bell,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  GripVertical,
  LayoutGrid,
  LogOut,
  Menu,
  Pin,
  Search,
  Settings,
  X,
} from "lucide-react";
import { useAuth } from "@/lib/auth-context";
import { apiFetch, authApi } from "@/lib/api";
import { portalNavigation, PortalRole } from "@/lib/portal-navigation";
import PublicLogo from "./PublicLogo";
import { NavigationIcon } from "./NavigationIcon";
import { ScreenshotPrivacy } from "./ScreenshotPrivacy";
import SchoolLogo from "./SchoolLogo";
import { Presence, RouteMotion } from "./Motion";
import AcadivoAssistant from "./AcadivoAssistant";
import { AssistantLogo, useAssistantBrand } from "./AssistantBranding";
import { pinnedNavigationId } from "@/lib/pinned-navigation";

export default function PortalShell({
  role,
  children,
}: {
  role: PortalRole;
  children: React.ReactNode;
}) {
  const { user, clearSession, refreshUser } = useAuth();
  const assistantBrand = useAssistantBrand(user);
  const pathname = usePathname(),
    router = useRouter();
  const config = portalNavigation[role];
  const base =
    role !== "SUPER_ADMIN" && user?.school?.slug
      ? "/" + user.school.slug + "/" + config.scoped
      : config.root;
  const [passwordOpen, setPasswordOpen] = useState(false);
  const [pinnedIds, setPinnedIds] = useState<string[]>([]);
  const [pinsLoaded, setPinsLoaded] = useState(false);
  const [pinsBusy, setPinsBusy] = useState(false);
  const [pinsError, setPinsError] = useState("");
  const [branchPreferenceScope, setBranchPreferenceScope] = useState("");
  const touchPinDrag = useRef<{ id: string; y: number; moved: boolean } | null>(null);
  const parent = useOptionalParent();
  const parentChild = parent?.selected;
  const notificationEndpoint =
    "/workspace/notifications" +
    (role === "PARENT" && parentChild ? "?studentId=" + parentChild : "");
  const notificationScope = useRef(notificationEndpoint);
  notificationScope.current = notificationEndpoint;
  useEffect(() => {
    if (role === "PARENT") {
      setMenu(null);
      setNotifications(null);
    }
  }, [parentChild, role]);
  const [drawer, setDrawer] = useState(false),
    [menu, setMenu] = useState<"profile" | "notifications" | null>(null);
  const [query, setQuery] = useState(""),
    [assistant, setAssistant] = useState(false);
  const [notifications, setNotifications] = useState<any>(null),
    [notificationError, setNotificationError] = useState("");
  const nav = useRef<HTMLElement>(null),
    main = useRef<HTMLElement>(null),
    header = useRef<HTMLDivElement>(null);
  const focusOrigin = useRef<HTMLElement | null>(null);
  useEffect(() => {
    if (drawer || assistant || passwordOpen) {
      return () => {
        if (focusOrigin.current?.isConnected) focusOrigin.current.focus();
      };
    }
  }, [drawer, assistant, passwordOpen]);
  const storageKey = "acadivo:nav:" + user?.id + ":" + role;
  useEffect(() => {
    setBranchPreferenceScope(sessionStorage.getItem("acadivo:branch") || "all");
  }, [user?.id]);
  const billingOnly =
    role === "SCHOOL_ADMIN" &&
    (user?.school?.accountStatus === "DEACTIVATED" ||
      user?.status === "PENDING_APPROVAL" ||
      (!!user?.school?.status &&
        !["ACTIVE", "TRIAL"].includes(user.school.status)));
  const needsAttendanceSetup =
    role === "SCHOOL_ADMIN" &&
    !billingOnly &&
    !!user?.school &&
    !user.school.attendanceSetupCompletedAt &&
    (user.isOrganizationOwner || user.branchId === user.school._id);
  const seenNavKeys = new Set<string>();
  const groups = billingOnly
    ? [
        {
          label: "Subscription",
          items: [
            { label: "Subscription status", path: "/subscription" },
            { label: "Payment verification", path: "/payments" },
          ],
        },
      ]
    : config.groups.map((group) => ({
        ...group,
        items: group.items.filter((item) => {
          const navKey = (item.path || item.label).toLowerCase();
          if (seenNavKeys.has(navKey)) return false;

          const isAllowed =
            (role === "SUPER_ADMIN" || !["/subscription", "/payments"].includes(item.path) || canManageSchoolBilling(user)) &&
            (!item.permission ||
              user?.permissions?.includes(item.permission)) &&
            (role === "SUPER_ADMIN" ||
              !routeFeature(config.root + item.path) ||
              !!user?.features?.includes(
                routeFeature(config.root + item.path)!,
              )) &&
            (item.path !== "/attendance/devices" ||
              user?.school?.attendanceMode === "BIOMETRIC") &&
            (!item.path.startsWith("/organization") ||
              user?.isOrganizationOwner);

          if (isAllowed) {
            seenNavKeys.add(navKey);
          }
          return isAllowed;
        }),
      }));
  const links = groups.flatMap((group) => group.items);
  const pinnedItems = pinnedIds
    .map((id) => links.find((item) => pinnedNavigationId(role, item.path) === id))
    .filter((item): item is (typeof links)[number] => !!item);
  useEffect(() => {
    if (!user?.id || !branchPreferenceScope) return;
    let live = true;
    setPinsLoaded(false);
    setPinnedIds([]);
    setPinsError("");
    apiFetch("/workspace/pinned-pages")
      .then((response) => {
        if (live) {
          setPinnedIds(Array.isArray(response.data?.items) ? response.data.items : []);
          setPinsLoaded(true);
          setPinsError("");
        }
      })
      .catch((error: any) => {
        if (live) {
          setPinsLoaded(false);
          setPinsError(error?.message || "Pinned pages could not be loaded. Reload to retry.");
        }
      });
    return () => { live = false; };
  }, [user?.id, role, branchPreferenceScope, user?.branchId, user?.school?._id, user?.school?.plan, user?.school?.status, user?.permissions, user?.features]);
  async function savePinnedPages(next: string[]) {
    if (pinsBusy) return;
    const previous = pinnedIds;
    setPinnedIds(next);
    setPinsBusy(true);
    setPinsError("");
    try {
      const response = await apiFetch("/workspace/pinned-pages", { method: "PUT", body: JSON.stringify({ items: next }) });
      setPinnedIds(Array.isArray(response.data?.items) ? response.data.items : next);
    } catch (error: any) {
      setPinnedIds(previous);
      setPinsError(error?.message || "Pinned pages could not be saved. Your previous order was restored.");
    } finally { setPinsBusy(false); }
  }
  function movePinnedItem(sourceId: string, targetId: string) {
    if (pinsBusy || sourceId === targetId) return;
    const next = [...pinnedIds];
    const sourceIndex = next.indexOf(sourceId), targetIndex = next.indexOf(targetId);
    if (sourceIndex < 0 || targetIndex < 0) return;
    next.splice(sourceIndex, 1);
    next.splice(targetIndex, 0, sourceId);
    void savePinnedPages(next);
  }
  function togglePinnedItem(id: string) {
    if (pinsBusy) return;
    void savePinnedPages(pinnedIds.includes(id) ? pinnedIds.filter((item) => item !== id) : [...pinnedIds, id]);
  }
  const current =
    links
      .filter((item) => item.path && pathname.startsWith(base + item.path))
      .sort((a, b) => b.path.length - a.path.length)[0]?.label || "Overview";
  useEffect(() => {
    if (nav.current)
      nav.current.scrollTop = Number(sessionStorage.getItem(storageKey) || 0);
  }, [storageKey]);
  useEffect(() => {
    setDrawer(false);
    setMenu(null);
    setQuery("");
    main.current?.scrollTo({ top: 0 });
  }, [pathname]);
  useEffect(() => {
    function close(event: MouseEvent) {
      if (header.current && !header.current.contains(event.target as Node)) {
        setMenu(null);
        setQuery("");
      }
    }
    function escape(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setDrawer(false);
        setMenu(null);
        setAssistant(false);
        setQuery("");
      }
    }
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", escape);
    };
  }, []);
  useEffect(() => {
    if (!drawer) return;
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = previous;
    };
  }, [drawer]);
  useEffect(() => {
    if (!user?.id || billingOnly || (role === "PARENT" && !parentChild)) return;
    let live = true;
    const refresh = () => {
      if (document.visibilityState !== "visible") return;
      apiFetch(notificationEndpoint)
        .then((response) => {
          if (live) setNotifications(response.data);
        })
        .catch(() => {});
    };
    refresh();
    const timer = window.setInterval(refresh, 60_000);
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      live = false;
      window.clearInterval(timer);
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [user?.id, billingOnly, notificationEndpoint, parentChild, role]);
  async function openNotifications() {
    if (menu === "notifications") {
      setMenu(null);
      return;
    }
    setMenu("notifications");
    setNotificationError("");
    setNotifications(null);
    try {
      const scope = notificationEndpoint;
      const result = await apiFetch(scope);
      if (notificationScope.current === scope) setNotifications(result.data);
    } catch (e: any) {
      setNotificationError(e.message);
    }
  }
  async function markRead(id: string) {
    try {
      await apiFetch("/workspace/notifications/" + id + "/read", {
        method: "PATCH",
      });
      setNotifications((previous: any) => ({
        ...previous,
        items: previous.items.map((item: any) =>
          item.id === id ? { ...item, isRead: true } : item,
        ),
        unreadCount: Math.max(0, previous.unreadCount - 1),
      }));
    } catch (e: any) {
      setNotificationError(e.message);
    }
  }
  async function logout() {
    if (
      !(await confirmAction(
        "Are you sure you want to log out of your Acadivo account?",
        { title: "Confirm Logout", confirmLabel: "Log Out" },
      ))
    )
      return;
    try {
      await authApi.logout();
    } finally {
      clearSession();
      router.replace(
        user?.school?.slug ? "/" + user.school.slug + "/login" : "/login",
      );
    }
  }
  const brand = (
    <Link
      href={base}
      className="ui-sidebar-brand block px-6 py-5 border-b border-zinc-200"
    >
      <PublicLogo className="w-32" />
      {role !== "SUPER_ADMIN" && (
        <div className="mt-4 flex items-center gap-2.5">
          <div className="grid h-9 w-9 shrink-0 place-items-center rounded-lg border border-zinc-200 bg-zinc-50 text-sm font-semibold">
            <SchoolLogo />
          </div>
          <div className="min-w-0">
            <p className="truncate text-sm font-semibold text-zinc-900">
              {user?.school?.name || "Your school"}
            </p>
            <p className="text-[11px] text-zinc-500">{config.title}</p>
          </div>
        </div>
      )}
      {role === "SUPER_ADMIN" && (
        <p className="mt-3 text-xs text-zinc-500">{config.title}</p>
      )}
    </Link>
  );
  const navigation = (mobile = false) => (
    <nav
      ref={mobile ? undefined : nav}
      aria-label={config.title}
      onScroll={(event) => {
        if (!mobile)
          sessionStorage.setItem(
            storageKey,
            String(event.currentTarget.scrollTop),
          );
      }}
      className="ui-sidebar-nav min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 py-4"
    >
      {pinsLoaded && pinnedItems.length > 0 && (
        <section aria-label="Pinned Pages" className="mb-5 border-b border-zinc-100 pb-3">
          <h2 className="px-3 mb-2 text-[10px] font-semibold uppercase tracking-[0.12em] text-zinc-500">Pinned Pages</h2>
          {pinnedItems.map((item, index) => {
            const id = pinnedNavigationId(role, item.path);
            const active = pathname === base + item.path.split("?")[0];
            return (
              <div key={id} data-pinned-id={id} onDragOver={(event) => event.preventDefault()} onDrop={(event) => { event.preventDefault(); event.stopPropagation(); movePinnedItem(event.dataTransfer.getData("text/plain"), id); }} className="group mb-0.5 flex items-center gap-1 rounded-md">
                <button type="button" draggable={!pinsBusy} disabled={pinsBusy || pinnedItems.length < 2} title="Drag to reorder" aria-label={`Drag to reorder ${item.label}; use the move buttons for keyboard access`} className="touch-none cursor-grab rounded p-1 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-700 disabled:cursor-default" onDragStart={(event) => { event.dataTransfer.effectAllowed = "move"; event.dataTransfer.setData("text/plain", id); }} onTouchStart={(event) => { touchPinDrag.current = { id, y: event.touches[0]?.clientY || 0, moved: false }; }} onTouchMove={(event) => { const drag = touchPinDrag.current; const touch = event.touches[0]; if (!drag || !touch || Math.abs(touch.clientY - drag.y) < 8) return; drag.moved = true; event.preventDefault(); }} onTouchEnd={(event) => { const drag = touchPinDrag.current; touchPinDrag.current = null; if (!drag?.moved) return; const touch = event.changedTouches[0]; const target = touch && document.elementFromPoint(touch.clientX, touch.clientY)?.closest<HTMLElement>("[data-pinned-id]"); if (target?.dataset.pinnedId) movePinnedItem(drag.id, target.dataset.pinnedId); }}>
                  <GripVertical size={14} />
                </button>
                <Link href={base + item.path} aria-current={active ? "page" : undefined} className={"flex min-w-0 flex-1 items-center gap-2.5 rounded-md px-2 py-2 text-[13px] font-medium transition-colors " + (active ? "bg-red-50 text-brand-600" : "text-zinc-600 hover:bg-zinc-100 hover:text-zinc-950")}>
                  <NavigationIcon label={item.label} />
                  <span className="min-w-0 flex-1 truncate">{item.label}</span>
                  {active && <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-brand-600" />}
                </Link>
                <div className="flex shrink-0 items-center">
                  <button type="button" disabled={pinsBusy || index === 0} title={`Move ${item.label} up`} aria-label={`Move ${item.label} up`} onClick={() => movePinnedItem(id, pinnedIds[index - 1])} className="rounded p-1 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-800 disabled:hidden md:opacity-0 md:group-hover:opacity-100 md:group-focus-within:opacity-100"><ChevronUp size={13} /></button>
                  <button type="button" disabled={pinsBusy || index === pinnedItems.length - 1} title={`Move ${item.label} down`} aria-label={`Move ${item.label} down`} onClick={() => movePinnedItem(id, pinnedIds[index + 1])} className="rounded p-1 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-800 disabled:hidden md:opacity-0 md:group-hover:opacity-100 md:group-focus-within:opacity-100"><ChevronDown size={13} /></button>
                  <button type="button" disabled={pinsBusy} title="Unpin page" aria-label={`Unpin ${item.label}`} aria-pressed="true" onClick={() => togglePinnedItem(id)} className="rounded p-1 text-brand-600 hover:bg-red-50 disabled:opacity-40"><Pin size={14} fill="currentColor" /></button>
                </div>
              </div>
            );
          })}
        </section>
      )}
      {pinsError && <p role="status" className="mb-3 rounded-md bg-red-50 px-3 py-2 text-xs text-red-700">{pinsError}</p>}
      {groups.map(
        (group) =>
          group.items.length > 0 && (
            <section key={group.label} className="mb-5">
              <h2 className="px-3 mb-2 text-[10px] font-semibold uppercase tracking-[0.12em] text-zinc-500">
                {group.label}
              </h2>
              {group.items.map((item) => {
                const active = pathname === base + item.path.split("?")[0];
                const id = pinnedNavigationId(role, item.path);
                const pinned = pinnedIds.includes(id);
                return (
                  <div key={item.path} className="group mb-0.5 flex items-center gap-1 rounded-md">
                    <Link href={base + item.path} aria-current={active ? "page" : undefined} className={"flex min-w-0 flex-1 items-center gap-2.5 rounded-md px-3 py-2 text-[13px] font-medium transition-colors " + (active ? "bg-red-50 text-brand-600" : "text-zinc-600 hover:bg-zinc-100 hover:text-zinc-950")}>
                      <NavigationIcon label={item.label} />
                      <span className="min-w-0 flex-1 truncate">{item.label}</span>
                      {active && <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-brand-600" />}
                    </Link>
                    <button type="button" disabled={!pinsLoaded || pinsBusy} title={pinned ? "Unpin page" : "Pin page"} aria-label={`${pinned ? "Unpin" : "Pin"} ${item.label}`} aria-pressed={pinned} onClick={() => togglePinnedItem(id)} className={"shrink-0 rounded p-1.5 transition-colors hover:bg-red-50 disabled:opacity-40 " + (pinned ? "text-brand-600" : mobile ? "text-zinc-400" : "text-zinc-400 opacity-100 md:opacity-0 md:group-hover:opacity-100 md:group-focus-within:opacity-100")}>
                      <Pin size={14} fill={pinned ? "currentColor" : "none"} />
                    </button>
                  </div>
                );
              })}
            </section>
          ),
      )}
    </nav>
  );
  const footer = (
      <div className="shrink-0 border-t border-zinc-200 px-5 py-4">
        <button
          onClick={() => (
            (focusOrigin.current = document.activeElement as HTMLElement),
            setAssistant(true)
          )}
          disabled={billingOnly}
          className="flex w-full items-center gap-2 rounded-md border border-zinc-200 bg-white px-3 py-2 text-sm font-medium hover:bg-zinc-50 disabled:opacity-40"
        >
          <AssistantLogo brand={assistantBrand} size="compact" decorative />
          <span>Acadivo AI</span>
          <ChevronRight size={14} className="ml-auto" />
        </button>
      </div>
    );
  return (
    <div
      data-role={role}
      className="portal-shell ui-workspace flex h-dvh overflow-hidden bg-[#f7f7f5] text-[#20232a]"
    >
      <a href="#workspace-content" className="ui-skip-link">
        Skip to workspace
      </a>
      <aside className="ui-sidebar fixed inset-y-0 left-0 z-30 hidden w-64 flex-col border-r border-zinc-200 bg-white md:flex">
        {brand}
        {navigation()}
        {footer}
      </aside>
      <Presence show={drawer} kind="drawer">
        <div className="fixed inset-0 z-50 flex md:hidden">
          <button
            className="absolute inset-0 bg-black/30"
            onClick={() => setDrawer(false)}
            aria-label="Close navigation"
          />
          <aside
            role="dialog"
            aria-modal="true"
            aria-label="Navigation"
            onKeyDown={(event) => {
              if (event.key !== "Tab") return;
              const controls =
                event.currentTarget.querySelectorAll<HTMLElement>(
                  "a[href],button:not(:disabled)",
                );
              const first = controls[0],
                last = controls[controls.length - 1];
              if (event.shiftKey && document.activeElement === first) {
                event.preventDefault();
                last?.focus();
              } else if (!event.shiftKey && document.activeElement === last) {
                event.preventDefault();
                first?.focus();
              }
            }}
            className="relative flex h-full w-72 max-w-[85vw] flex-col bg-white"
          >
            <button
              autoFocus
              className="absolute right-3 top-4 p-2"
              onClick={() => setDrawer(false)}
              aria-label="Close navigation"
            >
              <X size={18} />
            </button>
            {brand}
            {navigation(true)}
            {footer}
          </aside>
        </div>
      </Presence>
      <div className="flex min-w-0 flex-1 flex-col md:ml-64">
        <div
          ref={header}
          className="ui-workspace-topbar relative z-40 shrink-0 border-b border-zinc-200 bg-white"
        >
          <header className="ui-topbar-row flex h-16 items-center gap-3 px-4 lg:px-7">
            <button
              onClick={() => (
                (focusOrigin.current = document.activeElement as HTMLElement),
                setDrawer(true)
              )}
              className="rounded-md p-2 hover:bg-zinc-100 md:hidden"
              aria-label="Open navigation"
            >
              <Menu size={20} />
            </button>
            <div className="hidden min-w-0 items-center gap-2 text-sm md:flex">
              <span className="text-zinc-500">Workspace</span>
              <ChevronRight size={14} className="text-zinc-400" />
              <span className="truncate font-medium">{current}</span>
            </div>
            <div className="ui-topbar-search relative ml-auto hidden w-60 lg:block">
              <Search
                className="ui-topbar-search-icon absolute left-3 text-zinc-400"
                size={16}
              />
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Find a page…"
                aria-label="Search navigation"
                className="ui-topbar-control h-10 w-full rounded-md border border-zinc-200 bg-zinc-50 pl-9 pr-3 text-xs"
              />
              {query && (
                <div className="absolute left-0 top-full mt-2 max-h-72 w-full overflow-auto rounded-lg border bg-white p-1 shadow-lg">
                  {links
                    .filter((item) =>
                      item.label.toLowerCase().includes(query.toLowerCase()),
                    )
                    .map((item) => (
                      <Link
                        key={item.path}
                        href={base + item.path}
                        className="block rounded px-3 py-2 text-sm hover:bg-zinc-50"
                      >
                        {item.label}
                      </Link>
                    ))}
                  {!links.some((item) =>
                    item.label.toLowerCase().includes(query.toLowerCase()),
                  ) && (
                    <p className="p-3 text-xs text-zinc-500">
                      No matching pages.
                    </p>
                  )}
                </div>
              )}
            </div>
            {!billingOnly && <BranchSwitcher />}
            {!billingOnly && (
              <button
                onClick={() => (
                  (focusOrigin.current = document.activeElement as HTMLElement),
                  setAssistant(true)
                )}
                title="Open Acadivo AI"
                className="ui-topbar-assistant hidden h-10 shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-md border px-3 text-xs font-medium hover:bg-zinc-50 sm:inline-flex"
              >
                <AssistantLogo brand={assistantBrand} size="compact" decorative />
                Ask Acadivo
              </button>
            )}
            {!billingOnly && (
              <button
                onClick={() => void openNotifications()}
                disabled={role === "PARENT" && !parentChild}
                aria-label="Notifications"
                aria-expanded={menu === "notifications"}
                className="relative rounded-md p-2 hover:bg-zinc-100"
              >
                <Bell size={18} />
                {notifications?.unreadCount > 0 && (
                  <span className="absolute right-1 top-1 h-2 w-2 rounded-full bg-brand-600" />
                )}
              </button>
            )}
            <button
              onClick={() => setMenu(menu === "profile" ? null : "profile")}
              aria-label="Account menu"
              aria-expanded={menu === "profile"}
              className="flex min-w-0 items-center gap-2 border-l border-zinc-200 pl-3"
            >
              <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-zinc-100 text-xs font-semibold">
                {user?.name?.slice(0, 2).toUpperCase()}
              </span>
              <span className="hidden text-left sm:block">
                <span className="block max-w-36 truncate text-xs font-semibold">
                  {user?.name}
                </span>
                <span className="block text-[10px] text-zinc-500">
                  {config.title}
                </span>
              </span>
              <ChevronDown size={14} />
            </button>
          </header>
          <Presence show={menu === "profile"} kind="popover">
            <div className="absolute right-4 top-14 w-64 rounded-lg border border-zinc-200 bg-white p-2 shadow-lg">
              <div className="border-b px-3 py-3">
                <p className="text-sm font-semibold">{user?.name}</p>
                <p className="break-all text-xs text-zinc-500">{user?.email}</p>
                <p className="mt-1 text-xs text-zinc-500">
                  {user?.school?.name || "Acadivo platform"}
                </p>
              </div>
              {!billingOnly && (
                <Link
                  href={
                    base +
                    (links.some((item) => item.path === "/profile")
                      ? "/profile"
                      : "/settings")
                  }
                  className="flex items-center gap-2 rounded px-3 py-2 text-sm hover:bg-zinc-50"
                >
                  <Settings size={15} />
                  Account & settings
                </Link>
              )}
              <button
                onClick={() => {
                  setMenu(null);
                  ((focusOrigin.current =
                    header.current?.querySelector<HTMLButtonElement>(
                      'button[aria-label="Account menu"]',
                    ) || null),
                    setPasswordOpen(true));
                }}
                className="block w-full rounded px-3 py-2 text-left text-sm hover:bg-zinc-50"
              >
                Change password
              </button>
              <button
                onClick={() => void logout()}
                className="flex w-full items-center gap-2 rounded px-3 py-2 text-sm text-red-700 hover:bg-red-50"
              >
                <LogOut size={15} />
                Sign out
              </button>
            </div>
          </Presence>
          <Presence show={menu === "notifications"} kind="popover">
            <div className="absolute right-4 top-14 max-h-[70vh] w-[min(360px,calc(100vw-32px))] overflow-auto rounded-lg border border-zinc-200 bg-white p-4 shadow-lg">
              <h2 className="text-sm font-semibold">Notifications</h2>
              {notificationError ? (
                <p role="alert" className="mt-3 text-xs text-red-700">
                  {notificationError}
                </p>
              ) : !notifications ? (
                <p className="mt-3 text-xs text-zinc-500">
                  Loading notifications…
                </p>
              ) : notifications.items.length ? (
                notifications.items.map((item: any) => (
                  <article
                    key={item.id}
                    className="border-b py-3 last:border-0"
                  >
                    <p className="text-sm font-medium">{item.title}</p>
                    <p className="mt-1 text-xs leading-relaxed text-zinc-600">
                      {item.content}
                    </p>
                    <p className="mt-2 text-[10px] text-zinc-400">
                      {new Date(item.createdAt).toLocaleString()}
                    </p>
                    {item.canMarkRead && !item.isRead && (
                      <button
                        onClick={() => void markRead(item.id)}
                        className="mt-2 text-xs font-medium text-brand-600"
                      >
                        Mark as read
                      </button>
                    )}
                  </article>
                ))
              ) : (
                <p className="mt-4 text-xs text-zinc-500">
                  No notifications available.
                </p>
              )}
            </div>
          </Presence>
        </div>
        {canManageSchoolBilling(user) && (
          <SubscriptionWarning href={base + "/subscription"} />
        )}
        <main
          ref={main}
          id="workspace-content"
          tabIndex={-1}
          className="portal-content min-h-0 min-w-0 flex-1 overflow-y-auto overscroll-contain p-4 sm:p-6 lg:p-8"
        >
          <RouteMotion>
            <div className="workspace-pages mx-auto max-w-[1440px]">
              {role === "SCHOOL_ADMIN" && !billingOnly && (
                <DocumentStyleSetupNotice base={base} />
              )}
              {user?.isOrganizationOwner && !user.branchId && (
                <p className="mb-4 rounded-lg border bg-white px-4 py-3 text-xs text-zinc-600">
                  Viewing all branches. Choose a specific branch before creating
                  or editing campus records.
                </p>
              )}
              {billingOnly &&
              !pathname.endsWith("/payments") &&
              !pathname.endsWith("/subscription") ? (
                <p className="text-sm text-zinc-500">
                  Opening subscription settings…
                </p>
              ) : needsAttendanceSetup ? (
                <AttendanceSetup
                  mandatory
                  onComplete={() => void refreshUser()}
                />
              ) : (
                children
              )}
            </div>
          </RouteMotion>
        </main>
      </div>
      <Presence show={passwordOpen} kind="modal">
        <ChangePassword onClose={() => setPasswordOpen(false)} />
      </Presence>
      <ScreenshotPrivacy />
      {user && !billingOnly && (
        <button
          type="button"
          aria-label="Open Acadivo Intelligence"
          aria-haspopup="dialog"
          aria-expanded={assistant && !billingOnly}
          title="Open Acadivo Intelligence"
          className="fixed bottom-[max(1rem,env(safe-area-inset-bottom))] right-[max(1rem,env(safe-area-inset-right))] z-40 inline-flex rounded-full shadow-lg shadow-slate-900/15 hover:shadow-xl focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-rose-700 motion-safe:transition motion-safe:hover:-translate-y-1 print:hidden sm:bottom-6 sm:right-6"
          onClick={(event) => {
            focusOrigin.current = event.currentTarget;
            setAssistant(true);
          }}
        >
          <AssistantLogo brand={assistantBrand} size="launcher" decorative />
        </button>
      )}
      <Presence
          show={assistant && !billingOnly}
        kind="drawer"
      >
        <AcadivoAssistant brand={assistantBrand} onClose={() => setAssistant(false)} />
      </Presence>
    </div>
  );
}
