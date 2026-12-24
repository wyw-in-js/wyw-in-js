const items = ['first', 'second'];

// A .js file on purpose: the plain JavaScript grammar rejects the JSX inside
// this callback with an error that does not name JSX.
export function List() {
  return (
    <ul>
      {items.map((item) => (
        <li key={item}>{item}</li>
      ))}
    </ul>
  );
}
