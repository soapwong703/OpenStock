import Link from "next/link";

export default function NotFound() {
  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-black px-6 text-center">
      <p className="text-sm font-bold uppercase tracking-[0.3em] text-teal-500">404</p>
      <h1 className="mt-4 text-3xl font-bold text-white md:text-4xl">Page not found</h1>
      <p className="mt-3 max-w-md text-gray-400">
        The page you&apos;re looking for doesn&apos;t exist or has moved.
      </p>
      <Link
        href="/"
        className="mt-8 rounded-lg border border-teal-600/50 bg-teal-500/10 px-6 py-2.5 text-sm font-medium text-teal-300 transition-colors hover:border-teal-500 hover:bg-teal-500/20"
      >
        Back to Dashboard
      </Link>
    </div>
  );
}
