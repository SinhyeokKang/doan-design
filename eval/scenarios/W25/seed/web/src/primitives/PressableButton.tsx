import type { ButtonHTMLAttributes } from "react";

export function PressableButton({ children, ...props }: ButtonHTMLAttributes<HTMLButtonElement>) {
  return <button {...props} type="button" className="btn btn-solid">{children}</button>;
}
