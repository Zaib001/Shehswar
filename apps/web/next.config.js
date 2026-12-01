/** @type {import('next').NextConfig} */

const nextConfig = {
  reactStrictMode: true,

  transpilePackages: [
    '@shehswar/types',
    '@shehswar/shared',
  ],

  poweredByHeader: false,

  output:
    process.env.NEXT_OUTPUT_STANDALONE === 'true'
      ? 'standalone'
      : undefined,

  async rewrites() {
    return [
      {
        source: '/api/v1/:path*',
        destination: 'http://127.0.0.1:4000/api/v1/:path*',
      },
    ];
  },

  experimental: {
    cpus: 1,
    workerThreads: false,
  },
};

module.exports = nextConfig;