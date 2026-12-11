import type { TreasuryAccount } from "@khoom/model";
import { Users } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Section, SectionHeader, SectionPanel } from "@/components/ui/section";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { ChainGlyph } from "@/components/wallets/ChainGlyph";
import { shortAddress } from "@/lib/format";
import { CHAIN_NAME, toWalletChain } from "@/network/api/chains";

export function SignersSection({ account }: { account: TreasuryAccount }) {
  const { signers, threshold } = account.settings;

  return (
    <Section>
      <SectionHeader
        icon={Users}
        title="Signers"
        count={`${threshold} of ${signers.length} must approve`}
        description="As the settings NFT lists them. An approval names a signer by its index, so the order never changes on its own."
        action={
          <Button
            variant="outline"
            size="sm"
            disabled
            title="Changing signers is a proposal the current signers approve. It comes with spending."
          >
            Change signers or threshold
          </Button>
        }
      />
      <SectionPanel divided={false}>
        <Table>
          <TableHeader>
            <TableRow className="border-border/60 hover:bg-transparent">
              <TableHead className="w-14">Index</TableHead>
              <TableHead>Signer</TableHead>
              <TableHead>Chain</TableHead>
              <TableHead>Key</TableHead>
              <TableHead className="text-right">Status</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {[...signers]
              .sort((a, b) => a.index - b.index)
              .map((signer) => (
                <TableRow key={signer.key} className="border-border/60">
                  <TableCell className="font-mono text-xs tabular-nums">{signer.index}</TableCell>
                  <TableCell className="font-medium">{signer.displayName}</TableCell>
                  <TableCell>
                    <span className="inline-flex items-center gap-1.5 text-xs">
                      <ChainGlyph chain={toWalletChain(signer.chain)} className="size-3.5" />
                      {CHAIN_NAME[signer.chain]}
                    </span>
                  </TableCell>
                  <TableCell>
                    <span className="font-mono text-xs text-muted-foreground" title={signer.key}>
                      {shortAddress(signer.key, 10, 8)}
                    </span>
                  </TableCell>
                  <TableCell className="text-right">
                    {/* The slot ORG-PLAN §5.3 reserved: a signer the admin changed but the
                        chain does not list yet reads "pending signer change" here. */}
                    <Badge variant="secondary">On chain</Badge>
                  </TableCell>
                </TableRow>
              ))}
          </TableBody>
        </Table>
      </SectionPanel>
    </Section>
  );
}
