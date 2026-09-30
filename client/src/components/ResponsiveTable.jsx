export default function ResponsiveTable({ columns, rows, rowKey, onRowClick, emptyText = '데이터가 없습니다.' }) {
  if (!rows || rows.length === 0) return <div className="empty">{emptyText}</div>;

  return (
    <>
      <div className="desktop-table">
        <table>
          <thead>
            <tr>
              {columns.map((col) => (
                <th key={col.key}>{col.label}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={rowKey(row)} onClick={onRowClick ? () => onRowClick(row) : undefined} style={onRowClick ? { cursor: 'pointer' } : undefined}>
                {columns.map((col) => (
                  <td key={col.key}>{col.render ? col.render(row) : row[col.key]}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="mobile-cards">
        {rows.map((row) => (
          <div className="mobile-card" key={rowKey(row)} onClick={onRowClick ? () => onRowClick(row) : undefined}>
            {columns.map((col) => (
              <div className="row" key={col.key}>
                <span className="k">{col.label}</span>
                <span>{col.render ? col.render(row) : row[col.key]}</span>
              </div>
            ))}
          </div>
        ))}
      </div>
    </>
  );
}
