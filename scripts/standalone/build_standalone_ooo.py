"""Build a Windows launcher or installer from an oOo portable ZIP."""

import argparse
import hashlib
import os
from pathlib import Path
import re
import subprocess
import tempfile
from zipfile import ZipFile


HERE = Path(__file__).resolve().parent
OUTPUTS = HERE.parent / "outputs"
FRAMEWORK = Path("C:/Windows/Microsoft.NET/Framework64/v4.0.30319")
SETUP_MANIFEST = '''<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<assembly xmlns="urn:schemas-microsoft-com:asm.v1" manifestVersion="1.0">
  <trustInfo xmlns="urn:schemas-microsoft-com:asm.v3">
    <security><requestedPrivileges><requestedExecutionLevel level="asInvoker" uiAccess="false" /></requestedPrivileges></security>
  </trustInfo>
  <application xmlns="urn:schemas-microsoft-com:asm.v3">
    <windowsSettings>
      <dpiAware xmlns="http://schemas.microsoft.com/SMI/2005/WindowsSettings">true</dpiAware>
      <dpiAwareness xmlns="http://schemas.microsoft.com/SMI/2016/WindowsSettings">System</dpiAwareness>
    </windowsSettings>
  </application>
</assembly>
'''


def build(version, *, setup=False):
    match = re.fullmatch(r"(\d+)\.(\d+)\.(\d+)-rc\.(\d+)", version)
    if not match:
        raise ValueError("Expected an oOo release-candidate version")
    archive = OUTPUTS / f"oOo-{version}-Portable.zip"
    destination = OUTPUTS / (f"oOo-{version}-Setup.exe" if setup else f"oOo-{version}.exe")
    prefix = f"oOo-{version}/"
    with archive.open("rb") as stream:
        bundle_hash = hashlib.file_digest(stream, "sha256").hexdigest()
    with ZipFile(archive) as zip_file:
        records = {}
        for entry in zip_file.infolist():
            if not entry.filename.startswith(prefix):
                raise ValueError("Unexpected ZIP member outside application root")
            if entry.is_dir():
                continue
            name = entry.filename[len(prefix):]
            if name.casefold() in records:
                raise ValueError("Duplicate Windows path in ZIP")
            with zip_file.open(entry) as stream:
                records[name.casefold()] = f"{hashlib.file_digest(stream, 'sha256').hexdigest()} {name}"
    with tempfile.TemporaryDirectory(prefix="ooo-standalone-", dir=HERE) as directory:
        folder = Path(directory)
        manifest = folder / "manifest.txt"
        manifest.write_text("\n".join(records.values()) + "\n", encoding="utf-8")
        source = (HERE / "StandaloneOoo.cs").read_text(encoding="utf-8")
        source = (source.replace("__FILE_VERSION__", ".".join(match.groups()))
                        .replace("__VERSION__", version).replace("__ZIP_HASH__", bundle_hash))
        program = folder / "StandaloneOoo.cs"
        program.write_text(source, encoding="utf-8-sig")
        executable = folder / destination.name
        icon = HERE / "weflow-reference/public/ooo.ico"
        compiler = [
            str(FRAMEWORK / "csc.exe"), "/nologo", "/target:winexe", "/platform:x64", "/optimize+",
            "/reference:System.IO.Compression.dll", "/reference:System.Windows.Forms.dll",
            f"/resource:{manifest},oOo.Manifest", f"/win32icon:{icon}",
        ]
        arguments = [f"/resource:{archive},oOo.Payload", f"/out:{executable}", str(program)]
        if setup:
            setup_program = HERE / "OooSetup.cs"
            brand = HERE / "weflow-reference/public/andromeda.jpg"
            windows_manifest = folder / "setup.manifest"
            windows_manifest.write_text(SETUP_MANIFEST, encoding="utf-8")
            compiler.extend(["/reference:System.Drawing.dll", "/reference:Microsoft.CSharp.dll", "/codepage:65001"])
            uninstaller = folder / "Uninstall.exe"
            subprocess.run([*compiler, "/main:OooUninstall", f"/out:{uninstaller}", str(program), str(setup_program)],
                           cwd=HERE, check=True)
            arguments.extend(["/main:OooSetup", f"/win32manifest:{windows_manifest}", f"/resource:{uninstaller},oOo.Uninstaller",
                              f"/resource:{brand},oOo.Andromeda", str(setup_program)])
        subprocess.run([*compiler, *arguments], cwd=HERE, check=True)
        result = subprocess.run([str(executable), "--verify"], cwd=HERE,
                                env=dict(os.environ, TEMP=str(folder), TMP=str(folder)),
                                stderr=subprocess.PIPE)
        if result.returncode:
            raise RuntimeError(result.stderr.decode("utf-8", errors="replace"))
        executable.replace(destination)
    with destination.open("rb") as stream:
        digest = hashlib.file_digest(stream, "sha256").hexdigest()
    print(f"{destination.name}: {destination.stat().st_size} bytes, SHA-256 {digest}", flush=True)
    return destination, digest


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("version")
    parser.add_argument("--setup", action="store_true")
    arguments = parser.parse_args()
    build(arguments.version, setup=arguments.setup)
