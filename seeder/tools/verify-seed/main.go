// Verify the generated paired CSVs without connecting to a database.
package main

import (
	"encoding/json"
	"flag"
	"fmt"
	"github.com/aidantiu/DBMS-Larp/seeder/internal/seedverify"
	"os"
)

func main() {
	dir := flag.String("dir", "", "generated seed directory")
	flag.Parse()
	if *dir == "" {
		fmt.Fprintln(os.Stderr, "--dir is required")
		os.Exit(2)
	}
	r, e := seedverify.Verify(*dir)
	if e != nil {
		fmt.Fprintln(os.Stderr, e)
		os.Exit(1)
	}
	if e = json.NewEncoder(os.Stdout).Encode(r); e != nil {
		fmt.Fprintln(os.Stderr, e)
		os.Exit(1)
	}
}
