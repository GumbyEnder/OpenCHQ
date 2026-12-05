// Dump instruction listing for a PHYSICAL address range (seg*16+off) in the flat ram space.
// Usage: -postScript PB599Range.java <physStartHex> <physEndHex> <outFile>
import ghidra.app.script.GhidraScript;
import ghidra.program.model.address.*;
import ghidra.program.model.listing.*;
import java.io.*;

public class PB599Range extends GhidraScript {
    public void run() throws Exception {
        String[] a = getScriptArgs();
        long start = Long.parseLong(a[0].replace("0x",""), 16), end = Long.parseLong(a[1].replace("0x",""), 16);
        PrintWriter out = new PrintWriter(new BufferedWriter(new FileWriter(a[2])));
        AddressSpace sp = currentProgram.getAddressFactory().getDefaultAddressSpace();
        Address cur = sp.getAddress(start);
        Address stop = sp.getAddress(end);
        int n = 0;
        while (cur.compareTo(stop) <= 0) {
            Instruction ins = getInstructionAt(cur);
            if (ins == null) { out.println(cur + "  (no insn)"); cur = cur.add(1); continue; }
            out.println(cur + "  " + ins);
            cur = ins.getMaxAddress().add(1);
            if (++n > 6000) break;
        }
        out.close();
        println("PB599_RANGE_OK n=" + n + " -> " + a[2]);
    }
}
