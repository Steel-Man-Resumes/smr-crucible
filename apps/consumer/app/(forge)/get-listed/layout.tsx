import type { Metadata } from "next";

export const metadata: Metadata = { title: { absolute: "Get listed | Steel Man Resumes" } };

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
