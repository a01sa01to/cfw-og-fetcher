import { elevation, UtilLink } from "@a01sa01to/ui";
import clsx from "clsx";
import { X } from "lucide-react";
import type { ReactNode } from "react";
import styles from "./card.module.css";

export default function Card({ children }: { children: ReactNode }) {
	return (
		<div className={clsx(styles.card, elevation[2])}>
			<UtilLink href=".." className={styles.close}>
				Close
				<X />
			</UtilLink>
			{children}
		</div>
	);
}
