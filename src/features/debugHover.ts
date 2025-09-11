import * as vscode from "vscode";

/**
 * Squelette pour la "phase 2":
 *  - L'idée réaliste côté VS Code: hooker le Debug Adapter (DAP) pour Node
 *    et, lorsqu'un hover/inspection rencontre une variable qui ressemble à un SelectQueryBuilder,
 *    envoyer une évaluation côté runtime (via 'evaluate' du DAP) pour faire `.compile()`
 *    et afficher un "Debug Hover" custom.
 *
 * Ici, on laisse un stub désactivé par défaut, afin d'itérer plus tard.
 */
export function registerDebugHoverFeature(
  context: vscode.ExtensionContext,
  options: { enabled: boolean }
) {
  if (!options.enabled) return;

  // Exemple d'accroche future:
  // vscode.debug.registerDebugAdapterTrackerFactory('node', {
  //   createDebugAdapterTracker(session: vscode.DebugSession) {
  //     return {
  //       onWillReceiveMessage: (m) => { /* ... */ },
  //       onDidSendMessage: (m) => { /* ... */ },
  //       onExit: () => { /* ... */ },
  //     };
  //   },
  // });

  // Ou encore: un HoverProvider qui détecte “SelectQueryBuilder” dans la source,
  // puis appelle une commande d’évaluation via le DAP:
  // vscode.languages.registerHoverProvider(['typescript','javascript'], { provideHover(...) { ... } });
}
