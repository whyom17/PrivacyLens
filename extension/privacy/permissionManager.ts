/**
 * PermissionManager — Controls connected agent permissions, allowed origins,
 * and high-risk action policies for SecureLens.
 */

import type { AgentAction, UiElement } from "../schemas/contracts";

export interface AgentIdentity {
  agentId: string;
  name: string;
  connectedAt: number;
  active: boolean;
}

export interface PermissionScope {
  allowedOrigins: string[];
  allowedTabs: number[];
  allowCapture: boolean;
  allowActions: boolean;
  requireHighRiskConfirmation: boolean;
  allowExternalNavigation: boolean;
}

export type PermissionCheckResult = {
  allowed: boolean;
  requiresUserConfirmation: boolean;
  reason?: string;
};

const DEFAULT_SCOPE: PermissionScope = {
  allowedOrigins: ["*"], // Restrictable by user in UI
  allowedTabs: [],
  allowCapture: true,
  allowActions: true,
  requireHighRiskConfirmation: true,
  allowExternalNavigation: false,
};

class PermissionManager {
  private currentAgent: AgentIdentity = {
    agentId: "agent-fastapi-vlm",
    name: "SecureLens Cloud VLM Agent",
    connectedAt: Date.now(),
    active: true,
  };

  private scope: PermissionScope = { ...DEFAULT_SCOPE };

  public getAgent(): AgentIdentity {
    return { ...this.currentAgent };
  }

  public getScope(): PermissionScope {
    return { ...this.scope };
  }

  public updateScope(partial: Partial<PermissionScope>): void {
    this.scope = { ...this.scope, ...partial };
  }

  public setAgentActive(active: boolean): void {
    this.currentAgent.active = active;
  }

  /**
   * Determine whether an action is high-risk.
   * Submit buttons, payment, deletion, external links, credential inputs.
   */
  public isHighRiskAction(
    action: AgentAction,
    elements: readonly UiElement[],
  ): boolean {
    if (action.type === "click") {
      if (action.target === "submit-claim") {
        return true;
      }
      const el = elements.find((item) => item.id === action.target);
      if (el) {
        const text = el.label.toLowerCase();
        if (
          /submit|pay|delete|purchase|send|transfer|confirm\s*order|checkout/i.test(
            text,
          )
        ) {
          return true;
        }
      }
    }

    if (action.type === "navigate") {
      return true; // External navigation is high risk
    }

    return false;
  }

  /**
   * Check if action is allowed under current permissions and origin bounds.
   */
  public checkActionPermission(
    action: AgentAction,
    elements: readonly UiElement[],
    origin?: string,
  ): PermissionCheckResult {
    if (!this.currentAgent.active) {
      return {
        allowed: false,
        requiresUserConfirmation: false,
        reason: "Agent is currently paused or disabled by user.",
      };
    }

    if (!this.scope.allowActions) {
      return {
        allowed: false,
        requiresUserConfirmation: false,
        reason: "Browser action execution is disabled by permission policy.",
      };
    }

    if (
      origin &&
      !this.scope.allowedOrigins.includes("*") &&
      !this.scope.allowedOrigins.some((allowed) => origin.startsWith(allowed))
    ) {
      return {
        allowed: false,
        requiresUserConfirmation: false,
        reason: `Action rejected: origin '${origin}' is not in the allowed origins list.`,
      };
    }

    const highRisk = this.isHighRiskAction(action, elements);
    if (highRisk && this.scope.requireHighRiskConfirmation) {
      return {
        allowed: true,
        requiresUserConfirmation: true,
        reason: "Action is high risk and requires explicit user confirmation.",
      };
    }

    return {
      allowed: true,
      requiresUserConfirmation: false,
    };
  }
}

export const permissionManager = new PermissionManager();
