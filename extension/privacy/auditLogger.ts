/**
 * AuditLogger — Local-only audit trail for SecureLens.
 * Strictly records local events for developer inspection and auditability.
 * ABSOLUTELY NO outbound transmission or network reporting of audit events.
 */

export type AuditEventType =
  | "capture"
  | "detect"
  | "redact"
  | "transmit"
  | "receive_action"
  | "validate"
  | "confirm"
  | "execute"
  | "token_resolution"
  | "security_alert"
  | "error";

export type AuditStatus = "success" | "warning" | "rejected" | "failed";

export interface AuditEvent {
  id: string;
  timestamp: number;
  eventType: AuditEventType;
  status: AuditStatus;
  sessionId?: string;
  tabId?: number;
  origin?: string;
  actionType?: string;
  target?: string;
  details: string;
  meta?: Record<string, unknown>;
}

class AuditLogger {
  private events: AuditEvent[] = [];
  private maxEvents: number = 200;

  public log(
    eventType: AuditEventType,
    status: AuditStatus,
    details: string,
    context?: {
      sessionId?: string;
      tabId?: number;
      origin?: string;
      actionType?: string;
      target?: string;
      meta?: Record<string, unknown>;
    },
  ): AuditEvent {
    const event: AuditEvent = {
      id: `audit-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      timestamp: Date.now(),
      eventType,
      status,
      details,
      sessionId: context?.sessionId,
      tabId: context?.tabId,
      origin: context?.origin,
      actionType: context?.actionType,
      target: context?.target,
      meta: context?.meta,
    };

    this.events.unshift(event);
    if (this.events.length > this.maxEvents) {
      this.events = this.events.slice(0, this.maxEvents);
    }

    return event;
  }

  public getEvents(limit: number = 50): AuditEvent[] {
    return this.events.slice(0, limit);
  }

  public clear(): void {
    this.events = [];
  }
}

export const auditLogger = new AuditLogger();
