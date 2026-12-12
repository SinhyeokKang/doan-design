import type { ButtonHTMLAttributes } from "react";

export function Pressable({ className = "", type = "button", ...props }: ButtonHTMLAttributes<HTMLButtonElement>) {
  return <button {...props} type={type} className={`btn btn-solid ${className}`} />;
}
