import * as vscode from 'vscode';
import { LocalRepository } from '../core/storage/localRepository';

export class EnvironmentStatusBar implements vscode.Disposable {
  private readonly item: vscode.StatusBarItem;

  constructor(private repository: LocalRepository) {
    this.item = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 100);
    this.item.command = 'localpost.switchEnvironment';
    this.item.tooltip = 'Switch active LocalPost environment';
    this.item.text = '$(symbol-variable) LocalPost: No Env';
    this.item.show();
    void this.refresh();
  }

  setRepository(repo: LocalRepository): void {
    this.repository = repo;
    void this.refresh();
  }

  async refresh(): Promise<void> {
    try {
      const activeEnv = await this.repository.getActiveEnvironment();
      this.item.text = activeEnv
        ? `$(symbol-variable) LocalPost: ${activeEnv.name}`
        : '$(symbol-variable) LocalPost: No Env';
      this.item.tooltip = activeEnv
        ? `Active LocalPost environment: ${activeEnv.name} (click to switch)`
        : 'No active LocalPost environment (click to switch)';
    } catch {
      this.item.text = '$(symbol-variable) LocalPost: No Env';
    }
  }

  dispose(): void {
    this.item.dispose();
  }
}
