// Decompile + disassemble named functions, one file each.
// Usage: -postScript PB599Func.java <outDir> <funcName> [funcName...]
import ghidra.app.script.GhidraScript;
import ghidra.app.decompiler.*;
import ghidra.program.model.address.*;
import ghidra.program.model.listing.*;
import ghidra.util.task.ConsoleTaskMonitor;
import java.io.*;

public class PB599Func extends GhidraScript {
    public void run() throws Exception {
        String[] a = getScriptArgs();
        String dir = a[0];
        new File(dir).mkdirs();
        DecompInterface dec = new DecompInterface();
        dec.openProgram(currentProgram);
        ConsoleTaskMonitor mon = new ConsoleTaskMonitor();
        for (int i = 1; i < a.length; i++) {
            String name = a[i];
            Function f = null;
            for (Function cand : currentProgram.getFunctionManager().getFunctions(true)) {
                if (cand.getName().equals(name)) { f = cand; break; }
            }
            if (f == null) { println("NOFUNC " + name); continue; }
            PrintWriter out = new PrintWriter(new BufferedWriter(new FileWriter(dir + "/" + name + ".txt")));
            out.println("/* " + f.getName() + " @ " + f.getEntryPoint() + " size=" + f.getBody().getNumAddresses() + " */");
            InstructionIterator it = currentProgram.getListing().getInstructions(f.getBody(), true);
            while (it.hasNext()) { Instruction ins = it.next(); out.println(ins.getAddress() + "  " + ins); }
            out.println("\n/* ---- decompiled ---- */");
            DecompileResults res = dec.decompileFunction(f, 120, mon);
            if (res.decompileCompleted() && res.getDecompiledFunction() != null)
                out.println(res.getDecompiledFunction().getC());
            else out.println("/* decompile failed: " + res.getErrorMessage() + " */");
            out.close();
            println("WROTE " + dir + "/" + name + ".txt");
        }
        println("PB599_FUNC_OK");
    }
}
