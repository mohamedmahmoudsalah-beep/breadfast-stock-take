/** @type {import('next').NextConfig} */
const nextConfig = {
  output: 'export',          // static site -> Cloudflare Pages (no server needed)
  trailingSlash: true,
  images: { unoptimized: true },
  eslint: { ignoreDuringBuilds: true },
};
export default nextConfig;
