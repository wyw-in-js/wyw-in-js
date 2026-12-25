---
'@wyw-in-js/transform': patch
---

Fix a case of stale CSS in watch mode after an edit of a file that is imported through a shared module, such as a barrel. When a file that uses other exports of the shared module was rebuilt first, files that use the edited value could keep the CSS of its previous version.
