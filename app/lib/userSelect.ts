import type { Prisma } from "@/generated/prisma/client";

/**
 * حقول المستخدم الآمنة لكل استجابات API — لا تُعاد password (المشفرة) أبدًا.
 * plainPassword لا تظهر هنا إطلاقًا؛ تُضاف صراحةً في userAdminSelect فقط.
 */
export const userPublicSelect = {
  id: true,
  email: true,
  name: true,
  role: true,
  phone: true,
  image: true,
  createdAt: true,
} satisfies Prisma.UserSelect;

/** نفس الحقول مع plainPassword — لصفحات الإدارة التي تعرض كلمة سر الطالب النصية */
export const userAdminSelect = {
  ...userPublicSelect,
  plainPassword: true,
} satisfies Prisma.UserSelect;
