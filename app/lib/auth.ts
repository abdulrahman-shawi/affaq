import type { NextAuthOptions } from "next-auth";
import { getServerSession } from "next-auth";
import CredentialsProvider from "next-auth/providers/credentials";
import bcrypt from "bcryptjs";
import { prisma } from "./prisma";
import type { Role } from "@/types";

export const authOptions: NextAuthOptions = {
  session: { strategy: "jwt" },
  pages: { signIn: "/login" },
  providers: [
    CredentialsProvider({
      name: "credentials",
      credentials: {
        identifier: { label: "الاسم أو البريد الإلكتروني", type: "text" },
        password: { label: "كلمة المرور", type: "password" },
      },
      async authorize(credentials) {
        if (!credentials?.identifier || !credentials.password) return null;

        // تسجيل الدخول بالاسم أو البريد الإلكتروني لجميع الأدوار
        const user = await prisma.user.findFirst({
          where: {
            OR: [
              { email: credentials.identifier },
              { name: credentials.identifier },
            ],
          },
        });
        if (!user) return null;

        const valid = await bcrypt.compare(credentials.password, user.password);
        if (!valid) return null;

        // منع الطلاب غير النشطين (موقوف / منتهي الاشتراك) من تسجيل الدخول
        if (user.role === "student") {
          const student = await prisma.student.findUnique({
            where: { userId: user.id },
          });
          if (student && student.status !== "active") {
            throw new Error(
              student.status === "suspended"
                ? "ACCOUNT_SUSPENDED"
                : "SUBSCRIPTION_EXPIRED"
            );
          }
        }

        return {
          id: user.id,
          email: user.email,
          name: user.name,
          role: user.role as Role,
          image: user.image,
        };
      },
    }),
  ],
  callbacks: {
    async jwt({ token, user, trigger, session }) {
      if (user) {
        token.id = user.id;
        token.role = user.role;
        token.image = user.image ?? null;
      }
      // تحديث الجلسة من العميل بعد تعديل الملف الشخصي (update() من useSession)
      if (trigger === "update" && session) {
        if (session.name !== undefined) token.name = session.name;
        if (session.email !== undefined) token.email = session.email;
        if (session.image !== undefined) token.image = session.image;
      }
      return token;
    },
    async session({ session, token }) {
      if (session.user) {
        session.user.id = token.id;
        session.user.role = token.role;
        session.user.image = token.image ?? null;
      }
      return session;
    },
  },
};

/**
 * المستخدم المسجل دخوله — أو null.
 * افتراضيًا يُمنع الطالب الموقوف/منتهي اشتراكه من كل API حتى لو كانت
 * جلسة JWT ما زالت صالحة (الفحص عند الدخول وحده لا يكفي) — يستثنى من ذلك
 * /api/students/me نفسه ليعيد الحالة للحارس الذي يُخرج الطالب ويوقّعه.
 */
export async function getSessionUser(
  opts: { skipStudentStatusCheck?: boolean } = {}
) {
  const session = await getServerSession(authOptions);
  const user = session?.user ?? null;
  if (!user) return null;
  if (!opts.skipStudentStatusCheck && user.role === "student") {
    const student = await prisma.student.findUnique({
      where: { userId: user.id },
      select: { status: true },
    });
    // سجل الطالب مفقود أو حالته ليست active — الجلسة لا تمنح صلاحية API
    if (student && student.status !== "active") return null;
  }
  return user;
}

export { roleDashboardPath } from "./roles";
