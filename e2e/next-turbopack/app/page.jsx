import { List } from './list';
import { titleClass, wrapperClass } from './styles';

export default function Home() {
  return (
    <div className={wrapperClass}>
      <h1 className={titleClass}>Hello WyW + Next.js</h1>
      <List />
    </div>
  );
}
