import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@ctrl-ui/react/ui/table";
import { Text } from "@ctrl-ui/react/ui/typography";

import { keyedByContent } from "./block-specs";
import type { CompareSpec } from "./compare-spec";

export function CompareBlock({ spec }: { spec: CompareSpec }) {
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>Case</TableHead>
          <TableHead>Before</TableHead>
          <TableHead>After</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {keyedByContent(spec.rows, (row) => row.case).map(({ key, item }) => (
          <TableRow key={key}>
            <TableCell>
              <Text size="caption">{item.case}</Text>
            </TableCell>
            <TableCell>
              <Text as="code" className="break-words" mono size="caption">
                {item.before}
              </Text>
            </TableCell>
            <TableCell>
              <Text as="code" className="break-words" mono size="caption">
                {item.after}
              </Text>
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}
