// Components in the shadcn/ui pattern, only those used by the screens (docs/stack.md §11; ADR-0001).
// Visual components make no network calls and do not know the protocol.
export { cn } from './cn.js';
export { Alert, AlertDescription, AlertTitle, alertVariants, type AlertProps } from './alert.js';
export { Badge, badgeVariants, type BadgeProps } from './badge.js';
export { Button, buttonVariants, type ButtonProps } from './button.js';
export { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from './card.js';
export { ConfirmDialog, type ConfirmDialogProps } from './confirm-dialog.js';
export { Input } from './input.js';
export { Label } from './label.js';
export { createQrMatrix, QrCode, qrPath, QUIET_ZONE_MODULES, type QrMatrix } from './qr-code.js';
