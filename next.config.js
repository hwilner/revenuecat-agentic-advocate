/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  // Type errors are not ignored: `npm run typecheck` runs the same check in
  // CI, and a build that ships unchecked types hides real defects.
  eslint: {
    ignoreDuringBuilds: true,
  },
};

export default nextConfig;
