import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  reactStrictMode: true,
  outputFileTracingIncludes: {
    '/api/rules': ['./skills/squat/**/*'],
    '/api/explain': ['./skills/squat/**/*'],
  },
};

export default nextConfig;
