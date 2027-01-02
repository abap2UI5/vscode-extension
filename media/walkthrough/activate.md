# Ctrl+F3 activates and reloads

Saving an ABAP class does not change what the server runs — only
**activation** does. That is why the preview reloads on activation, not on
save:

- **Ctrl+F3** (Cmd+F3 on macOS) in an app class that is a **file on disk**
  (an abapGit checkout) writes the class and its includes to the selected
  SAP system and activates it there. You are asked before the first push;
  **Compare Class with Server** shows the differences first. The class must
  already exist on the system.
- In a class **opened from the system** with the *ABAP remote filesystem*
  extension, Ctrl+F3 activates through that extension.
- On **Local (transpiled)** there is no activation: the app is rebuilt from
  the files on disk.
- Activating any other way (the ABAP extension's own button, even Eclipse)
  is noticed on the server, and the preview reloads too.
- A plain save only marks the preview *not activated*.

The behaviour is configurable with `abap2ui5.reloadOn`.
