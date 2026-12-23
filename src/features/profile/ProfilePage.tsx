import { useEffect, useState } from 'react';
import {
  Building2,
  CalendarClock,
  Globe,
  KeyRound,
  Moon,
  Pencil,
  ShieldCheck,
  Sun,
  User,
} from 'lucide-react';
import { apiRequest } from '../../shared/api/client';
import { useApp } from '../../shared/lib/app-context';
import { formatDateTime } from '../../shared/lib/format';
import { Field, inputClass } from '../../shared/ui/FormPrimitives';
import { InlineEditActions } from '../../shared/ui/InlineEditActions';
import { Panel } from '../../shared/ui/Panel';
import { SectionHero } from '../../shared/ui/SectionHero';
import { StatusLabel } from '../../shared/ui/StatusLabel';

function formatRoleLabel(role: string): string {
  return role
    .split('_')
    .filter(Boolean)
    .map((word) => word[0].toUpperCase() + word.slice(1))
    .join(' ');
}

export function ProfilePage() {
  const {
    user,
    profile,
    activeRole,
    isPlatformAdmin,
    isTenantAdmin,
    memberships,
    locale,
    setLocale,
    theme,
    toggleTheme,
    refreshProfile,
    notify,
    t,
  } = useApp();

  const activeUser = profile ?? user;
  const canEditOwnAccount = isPlatformAdmin || isTenantAdmin;

  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [displayName, setDisplayName] = useState(activeUser?.displayName ?? '');
  const [email, setEmail] = useState(activeUser?.email ?? '');
  const [formError, setFormError] = useState<string | null>(null);

  useEffect(() => {
    if (!editing && activeUser) {
      setDisplayName(activeUser.displayName ?? '');
      setEmail(activeUser.email ?? '');
    }
  }, [activeUser, editing]);

  if (!activeUser) return null;

  const initials =
    (activeUser.displayName || activeUser.username || 'U')
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((part) => part[0]?.toUpperCase() ?? '')
      .join('') || 'U';

  const handleSave = async (e?: React.FormEvent) => {
    e?.preventDefault();
    setFormError(null);
    const trimmedName = displayName.trim();
    const trimmedEmail = email.trim();
    if (!trimmedName) {
      setFormError(locale === 'fa' ? 'نام نمایشی نمی‌تواند خالی باشد.' : 'Display name cannot be empty.');
      return;
    }
    if (trimmedEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedEmail)) {
      setFormError(locale === 'fa' ? 'فرمت ایمیل نامعتبر است.' : 'Please enter a valid email address.');
      return;
    }

    setSaving(true);
    try {
      await apiRequest(`/users/${activeUser.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          displayName: trimmedName,
          email: trimmedEmail || undefined,
        }),
      });
      await refreshProfile();
      setEditing(false);
      notify(
        locale === 'fa' ? 'اطلاعات پروفایل با موفقیت به‌روزرسانی شد.' : 'Profile updated successfully.',
        'success',
      );
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Unable to update profile.');
    } finally {
      setSaving(false);
    }
  };

  const handleCancel = () => {
    setDisplayName(activeUser.displayName ?? '');
    setEmail(activeUser.email ?? '');
    setFormError(null);
    setEditing(false);
  };

  return (
    <div className="space-y-6">
      <SectionHero
        eyebrow={locale === 'fa' ? 'حساب کاربری' : 'Account'}
        title={t.nav.profile}
        description={
          locale === 'fa'
            ? 'اطلاعات حساب احراز هویت شده، سطح دسترسی، عضویت مستاجران و ترجیحات رابط کاربری.'
            : 'Authenticated account details, role permissions, tenant memberships, and display preferences.'
        }
        icon={User}
      />

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Main Profile Card */}
        <div className="lg:col-span-7 space-y-6">
          <Panel
            title={locale === 'fa' ? 'اطلاعات حساب' : 'Account Information'}
            subtitle={
              canEditOwnAccount
                ? editing
                  ? locale === 'fa'
                    ? 'در حال ویرایش — تیک را برای ذخیره یا ضربدر را برای انصراف بزنید.'
                    : 'Editing profile — click check to save or X to discard.'
                  : locale === 'fa'
                    ? 'برای ویرایش نام نمایشی یا ایمیل روی آیکون ویرایش کلیک کنید.'
                    : 'Click edit to update your display name or email address.'
                : locale === 'fa'
                  ? 'ویرایش اطلاعات پروفایل فقط توسط مدیر سیستم امکان‌پذیر است.'
                  : 'Profile fields are managed by your platform or tenant administrator.'
            }
            action={
              canEditOwnAccount ? (
                editing ? (
                  <InlineEditActions
                    onSave={() => void handleSave()}
                    onCancel={handleCancel}
                    saving={saving}
                    saveLabel={locale === 'fa' ? 'ذخیره تغییرات' : 'Save changes'}
                    cancelLabel={locale === 'fa' ? 'انصراف از ویرایش' : 'Cancel editing'}
                  />
                ) : (
                  <button
                    type="button"
                    onClick={() => setEditing(true)}
                    title={locale === 'fa' ? 'ویرایش پروفایل' : 'Edit profile'}
                    aria-label={locale === 'fa' ? 'ویرایش پروفایل' : 'Edit profile'}
                    className="w-7 h-7 rounded-[var(--gradian-radius-sm)] inline-flex items-center justify-center text-ink-muted bg-surface-muted border border-line hover:text-accent-ink hover:bg-accent-soft hover:border-[var(--gradian-primary-border)] transition-colors duration-150 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500/30"
                  >
                    <Pencil className="w-3.5 h-3.5" strokeWidth={1.65} aria-hidden="true" />
                  </button>
                )
              ) : undefined
            }
          >
            <form onSubmit={handleSave} className="p-5 space-y-5">
              {/* Identity Banner */}
              <div className="flex items-center gap-3.5 pb-4 border-b border-line-subtle">
                <span
                  className="w-14 h-14 rounded-2xl bg-gradient-to-br from-violet-100 to-indigo-100 dark:from-violet-500/25 dark:to-indigo-500/20 border border-violet-200/70 dark:border-violet-400/25 text-accent-ink text-lg font-semibold flex items-center justify-center shrink-0"
                  aria-hidden="true"
                >
                  {initials}
                </span>
                <div className="min-w-0">
                  <p className="text-[15px] font-semibold text-ink truncate">
                    {activeUser.displayName || activeUser.username}
                  </p>
                  <p className="text-[length:var(--gradian-fs-meta)] font-mono text-ink-muted truncate mt-0.5">
                    @{activeUser.username}
                  </p>
                  <div className="flex flex-wrap items-center gap-2 mt-1.5">
                    <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-accent-soft border border-[var(--gradian-primary-border)]/70 text-[10px] font-semibold text-accent-ink">
                      <ShieldCheck className="w-3 h-3" strokeWidth={1.7} aria-hidden="true" />
                      {formatRoleLabel(activeRole)}
                    </span>
                    <StatusLabel status={activeUser.status || 'active'} />
                  </div>
                </div>
              </div>

              {formError && (
                <div
                  role="alert"
                  className="rounded-[var(--gradian-radius-sm)] border border-rose-200 dark:border-rose-900/60 bg-rose-50 dark:bg-rose-950/35 px-3 py-2 text-[length:var(--gradian-fs-table-body)] text-rose-700 dark:text-rose-300"
                >
                  {formError}
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <Field label={locale === 'fa' ? 'نام نمایشی' : 'Display Name'} htmlFor="profile-display-name">
                  <input
                    id="profile-display-name"
                    type="text"
                    disabled={!editing}
                    className={inputClass}
                    value={displayName}
                    onChange={(e) => setDisplayName(e.target.value)}
                  />
                </Field>
                <Field label={locale === 'fa' ? 'نام کاربری' : 'Username'} htmlFor="profile-username">
                  <input
                    id="profile-username"
                    type="text"
                    disabled
                    dir="ltr"
                    className={`${inputClass} font-mono`}
                    value={activeUser.username}
                  />
                </Field>
                <Field label={locale === 'fa' ? 'ایمیل' : 'Email Address'} htmlFor="profile-email">
                  <input
                    id="profile-email"
                    type="email"
                    disabled={!editing}
                    dir="ltr"
                    className={inputClass}
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                  />
                </Field>
                <Field label={locale === 'fa' ? 'روش احراز هویت' : 'Auth Provider'} htmlFor="profile-provider">
                  <input
                    id="profile-provider"
                    type="text"
                    disabled
                    className={inputClass}
                    value={
                      activeUser.authProvider === 'ldap'
                        ? 'LDAP / Active Directory'
                        : locale === 'fa'
                          ? 'حساب محلی (Local)'
                          : 'Local Account'
                    }
                  />
                </Field>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-3 border-t border-line-subtle text-[length:var(--gradian-fs-meta)] text-ink-muted">
                <div className="inline-flex items-center gap-2">
                  <CalendarClock className="w-3.5 h-3.5 text-ink-subtle shrink-0" strokeWidth={1.65} aria-hidden="true" />
                  <span>
                    {locale === 'fa' ? 'آخرین ورود: ' : 'Last login: '}
                    <span className="text-ink-secondary font-medium">
                      {activeUser.lastLoginAt ? formatDateTime(activeUser.lastLoginAt, locale) : '—'}
                    </span>
                  </span>
                </div>
                <div className="inline-flex items-center gap-2">
                  <KeyRound className="w-3.5 h-3.5 text-ink-subtle shrink-0" strokeWidth={1.65} aria-hidden="true" />
                  <span>
                    {locale === 'fa' ? 'عضویت از: ' : 'Member since: '}
                    <span className="text-ink-secondary font-medium">
                      {activeUser.createdAt ? formatDateTime(activeUser.createdAt, locale) : '—'}
                    </span>
                  </span>
                </div>
              </div>
            </form>
          </Panel>
        </div>

        {/* Right Column: Preferences & Tenant Memberships */}
        <div className="lg:col-span-5 space-y-6">
          <Panel
            title={locale === 'fa' ? 'ترجیحات نمایش' : 'Interface Preferences'}
            subtitle={
              locale === 'fa'
                ? 'تنظیمات زبان و پوسته به‌صورت محلی روی مرورگر شما ذخیره می‌شود.'
                : 'Language direction and theme preferences are stored in your browser.'
            }
          >
            <div className="p-5 space-y-4">
              <div className="flex items-center justify-between gap-3">
                <span className="inline-flex items-center gap-2 text-[length:var(--gradian-fs-table-body)] font-medium text-ink">
                  <Globe className="w-4 h-4 text-ink-muted" strokeWidth={1.65} aria-hidden="true" />
                  {t.userMenu.language}
                </span>
                <div className="inline-flex items-center gap-1 p-1 rounded-full bg-surface-muted border border-line">
                  <button
                    type="button"
                    onClick={() => setLocale('en')}
                    className={`px-3 py-1 rounded-full text-[11px] font-medium transition-colors cursor-pointer ${
                      locale === 'en'
                        ? 'bg-obsidian text-[var(--gradian-obsidian-fg)] shadow-sm'
                        : 'text-ink-secondary hover:text-ink'
                    }`}
                  >
                    English
                  </button>
                  <button
                    type="button"
                    onClick={() => setLocale('fa')}
                    className={`px-3 py-1 rounded-full text-[11px] font-medium transition-colors cursor-pointer ${
                      locale === 'fa'
                        ? 'bg-obsidian text-[var(--gradian-obsidian-fg)] shadow-sm'
                        : 'text-ink-secondary hover:text-ink'
                    }`}
                  >
                    فارسی
                  </button>
                </div>
              </div>

              <div className="flex items-center justify-between gap-3 pt-3 border-t border-line-subtle">
                <span className="inline-flex items-center gap-2 text-[length:var(--gradian-fs-table-body)] font-medium text-ink">
                  {theme === 'light' ? (
                    <Sun className="w-4 h-4 text-ink-muted" strokeWidth={1.65} aria-hidden="true" />
                  ) : (
                    <Moon className="w-4 h-4 text-ink-muted" strokeWidth={1.65} aria-hidden="true" />
                  )}
                  {t.userMenu.theme}
                </span>
                <button
                  type="button"
                  onClick={toggleTheme}
                  className="h-8 px-3.5 rounded-full border border-line bg-surface hover:border-[var(--gradian-primary-border)] hover:bg-surface-hover text-[11.5px] font-medium text-ink inline-flex items-center gap-1.5 transition-colors cursor-pointer"
                >
                  {theme === 'light' ? (
                    <>
                      <Sun className="w-3.5 h-3.5 text-amber-500" strokeWidth={1.7} aria-hidden="true" />
                      <span>{t.userMenu.lightMode}</span>
                    </>
                  ) : (
                    <>
                      <Moon className="w-3.5 h-3.5 text-violet-400" strokeWidth={1.7} aria-hidden="true" />
                      <span>{t.userMenu.darkMode}</span>
                    </>
                  )}
                </button>
              </div>
            </div>
          </Panel>

          <Panel
            title={locale === 'fa' ? 'عضویت مستاجران' : 'Tenant Memberships'}
            subtitle={
              isPlatformAdmin
                ? locale === 'fa'
                  ? 'دسترسی کامل به تمام مستاجران به عنوان مدیر سیستم.'
                  : 'Full cross-tenant access as an Administrator.'
                : undefined
            }
          >
            <div className="p-5">
              {memberships.length === 0 ? (
                <p className="text-[length:var(--gradian-fs-table-body)] text-ink-muted">
                  {isPlatformAdmin
                    ? locale === 'fa'
                      ? 'مدیر سیستم نیازی به عضویت صریح در یک مستاجر خاص ندارد.'
                      : 'Global admin scope — no explicit tenant membership required.'
                    : locale === 'fa'
                      ? 'هنوز مستاجری برای این حساب تخصیص داده نشده است.'
                      : 'No tenant memberships assigned yet.'}
                </p>
              ) : (
                <ul className="divide-y divide-line-subtle border border-line rounded-[var(--gradian-radius-sm)] overflow-hidden">
                  {memberships.map((m) => (
                    <li
                      key={m.tenantId}
                      className="px-3.5 py-2.5 flex items-center justify-between gap-2 bg-surface text-[length:var(--gradian-fs-table-body)]"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <Building2 className="w-4 h-4 text-ink-subtle shrink-0" strokeWidth={1.65} aria-hidden="true" />
                        <div className="min-w-0">
                          <p className="font-medium text-ink truncate">{m.tenantName}</p>
                          <p className="text-[length:var(--gradian-fs-meta)] font-mono text-ink-muted truncate">
                            {m.tenantCode}
                          </p>
                        </div>
                      </div>
                      <span className="shrink-0 inline-flex items-center px-2 py-0.5 rounded-full bg-surface-muted border border-line text-[10px] font-medium text-ink-secondary">
                        {formatRoleLabel(m.role)}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </Panel>
        </div>
      </div>
    </div>
  );
}
