import type { Role } from './types';

// Arabic is the base language. English toggle arrives in the last stage;
// every user-facing string lives here so that step is a pure translation job.
export const ar = {
  appName: 'جرد بريد فاست',
  signInGoogle: 'الدخول بحساب Google',
  signInHint: 'سجّل دخولك بإيميل الشغل. مفيش باسورد.',
  signOut: 'تسجيل الخروج',
  loading: 'جاري التحميل…',
  deniedTitle: 'حسابك غير مضاف',
  deniedBody: 'الإيميل ده مش مسجّل في النظام. كلّم الأدمن عشان يضيفك.',
  home: 'الرئيسية',
  users: 'المستخدمين',
  branches: 'الفروع',
  soon: 'قريباً',
  save: 'حفظ',
  cancel: 'إلغاء',
  edit: 'تعديل',
  add: 'إضافة',
} as const;

export const roleLabel: Record<Role, string> = {
  admin: 'أدمن',
  accountant: 'محاسب',
  counter: 'جارد',
};
