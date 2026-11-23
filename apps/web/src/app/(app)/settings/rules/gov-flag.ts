/**
 * Government-portal switch as the rules page reads it (F-16, FX7.2): `fill` = the AI fills, the user still does every
 * gate and the submit; `off` = government hosts stay "you do it". The env is read only in lib/gov.ts.
 */
import { govAutomationOn } from "@/lib/gov";

export const govFillAllowed = govAutomationOn;
