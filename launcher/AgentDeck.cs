using System;
using System.Diagnostics;
using System.IO;
using System.Reflection;
using System.Windows.Forms;

[assembly: AssemblyTitle("AgentDeck")]
[assembly: AssemblyProduct("AgentDeck")]
[assembly: AssemblyCopyright("MIT License")]

/// <summary>Starts the bundled Node.js runtime without a console window.</summary>
static class Launcher
{
    [STAThread]
    static int Main()
    {
        string root = AppDomain.CurrentDomain.BaseDirectory;
        string node = Path.Combine(root, @"runtime\node.exe");
        string server = Path.Combine(root, @"app\server.js");
        try
        {
            if (!File.Exists(node) || !File.Exists(server)) throw new FileNotFoundException("Files are missing. Extract the whole zip file first.\nDosyalar eksik. Önce zip dosyasının tamamını çıkarın.");
            var info = new ProcessStartInfo(node, "\"" + server + "\"") { UseShellExecute = false, CreateNoWindow = true, WorkingDirectory = root };
            using (Process process = Process.Start(info))
            {
                // A failed start ends at once; a second start shows the running window and ends with 0.
                if (process.WaitForExit(6000) && process.ExitCode != 0) throw new InvalidOperationException("AgentDeck could not start / başlatılamadı (" + process.ExitCode + ").\n%LOCALAPPDATA%\\AgentDeck\\error.log");
            }
            return 0;
        }
        catch (Exception error)
        {
            MessageBox.Show(error.Message, "AgentDeck", MessageBoxButtons.OK, MessageBoxIcon.Error);
            return 1;
        }
    }
}
