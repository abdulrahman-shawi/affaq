import withPWAInit from "@ducanh2912/next-pwa";

const withPWA = withPWAInit({
  dest: "public",
  disable: process.env.NODE_ENV === "development",
  register: true,
  // نُبقي الكاش الافتراضي للأصول الثابتة، ونتجاوز قاعدة "apis" وحدها
  extendDefaultRuntimeCaching: true,
  runtimeCaching: [
    // استجابات API خاصة بالمستخدم — لا تُخزّن في الكاش إطلاقًا:
    // على جهاز مشترك قد تظهر بيانات مستخدم سابق عند بطء الشبكة أو انقطاعها
    {
      urlPattern: /^\/api\/.*$/i,
      handler: "NetworkOnly",
      method: "GET",
      options: {
        cacheName: "apis",
      },
    },
  ],
});

/** @type {import('next').NextConfig} */
const nextConfig = {
  experimental: {
    // تقليص حجم الحزمة عند أول تحميل — تجميع الواردات المستخدمة فقط
    optimizePackageImports: ["recharts", "lucide-react"],
  },
};

export default withPWA(nextConfig);
