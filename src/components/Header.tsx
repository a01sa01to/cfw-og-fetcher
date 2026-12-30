import { Header as HeaderUi, typography, UtilLink } from "@a01sa01to/ui";
import clsx from "clsx";
import styles from "./header.module.css";

export default function Header() {
	return (
		<HeaderUi>
			<p className={clsx(styles.title, typography["Std-22B-150"])}>
				OG Fetcher
			</p>
			<nav className={styles.nav}>
				<UtilLink href="/admin/we">Websites</UtilLink>
				<UtilLink href="/admin/tw">Tweets</UtilLink>
			</nav>
		</HeaderUi>
	);
}
